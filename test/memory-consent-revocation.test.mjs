import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {createController} from '../src/controller.mjs';
import {createMemoryStore} from '../src/memory/store.mjs';
import {createProjectStore} from '../src/project/store.mjs';

const systems=Object.fromEntries([['procurement',15331],['warehouse',15332]].map(([id,port])=>[id,{id,label:id,origin:`http://127.0.0.1:${port}`,url:`http://127.0.0.1:${port}/`}]));
const pageText='合成测试采购单已入库';
const password='synthetic-password-123';
const mockIdentity={companyId:'mock-acme',userId:'alice',provider:'mock'};
const preference={kind:'preference',title:'导出格式',content:'采购资料使用CSV格式',siteIds:[]};
const crypto=()=>{
  const key=randomBytes(32);
  return {available:()=>true,
    encrypt:text=>{const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv),body=Buffer.concat([cipher.update(text),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64');},
    decrypt:encoded=>{const bytes=Buffer.from(encoded,'base64'),cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));cipher.setAuthTag(bytes.subarray(12,28));return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8');}};
};
const browser=()=>({open:async()=>({mode:'automatic'}),observe:async()=>({text:pageText,elements:[]}),handoff:async()=>({}),cancel:async()=>{},close:async()=>{}});

async function localFixture(t){
  const dataDir=await mkdtemp(join(tmpdir(),'yuanyu-memory-revoke-')),cryptoAdapter=crypto();
  const controller=await createController({dataDir,cryptoAdapter,systems,BrowserWindow:class{},interactiveFactory:()=>browser()});
  t.after(async()=>{await controller.close();await rm(dataDir,{recursive:true,force:true});});
  return {controller,dataDir};
}

test('切换本机身份后记忆按身份隔离：他人看不到本人记忆，切回本人完整恢复',async t=>{
  const f=await localFixture(t);
  const saved=await f.controller.invoke('memory.save',preference);
  assert.equal(saved.status,'active');
  const before=await f.controller.snapshot();
  assert.equal(before.memory.available,true);assert.equal(before.memory.entries.length,1);

  await f.controller.invoke('identity.switch',{userId:'bob'});
  const other=await f.controller.snapshot();
  assert.deepEqual(other.memory.entries,[]);
  await f.controller.invoke('memory.save',{kind:'preference',title:'B的偏好',content:'B使用UTF8',siteIds:[]});
  assert.equal((await f.controller.snapshot()).memory.entries.length,1);

  await f.controller.invoke('identity.switch',{userId:'alice'});
  const back=await f.controller.snapshot();
  assert.equal(back.memory.entries.length,1);
  assert.equal(back.memory.entries[0].id,saved.id);
  assert.equal(back.memory.entries[0].content,preference.content);
  assert.ok(!back.memory.entries.some(entry=>entry.title==='B的偏好'));
});

async function agentFixture(t,{onRequest}={}){
  const dataDir=await mkdtemp(join(tmpdir(),'yuanyu-memory-consent-')),cryptoAdapter=crypto(),requests=[];
  let turn=0;
  const controller=await createController({dataDir,cryptoAdapter,systems,BrowserWindow:class{},interactiveFactory:()=>browser(),
    agentRequesterFactory:()=>async input=>{
      requests.push(structuredClone(input.messages??[]));turn++;
      if(onRequest)await onRequest({turn,input,dataDir,cryptoAdapter});
      if(turn===1)return {tool_calls:[{id:'m-1',type:'function',function:{name:'browser_open',arguments:JSON.stringify({siteId:'site-business'})}}]};
      if(turn===2)return {tool_calls:[{id:'m-2',type:'function',function:{name:'browser_observe',arguments:JSON.stringify({siteId:'site-business'})}}]};
      return {content:'根据当前合成页面，采购单已入库。'};
    }});
  t.after(async()=>{await controller.close();await rm(dataDir,{recursive:true,force:true});});
  return {controller,dataDir,requests};
}
async function prepared(t,options){
  const f=await agentFixture(t,options);
  const site=await f.controller.invoke('site.register',{id:'site-business',label:'合成业务配置',origin:'https://fixture.example.invalid',entryPath:'/',paths:['/']});
  const entry=await f.controller.invoke('memory.save',preference);
  return {...f,site,entry};
}
const start=(f,consent)=>f.controller.invoke('agent.start',{goal:'查看合成业务状态',siteIds:[f.site.id],mode:'compatible_browser',consent});

test('选定记忆外发必须逐次明确同意，且拒绝不在本人可用范围内的选择',async t=>{
  const f=await prepared(t);
  await assert.rejects(start(f,{taskText:true,pageContent:true,memoryIds:[f.entry.id]}),/MEMORY_CONSENT_REQUIRED/);
  await assert.rejects(start(f,{taskText:true,pageContent:true,memory:true,memoryIds:['missing-id']}),/MEMORY_SELECTION_INVALID|MEMORY_SELECTION_CHANGED/);
  await assert.rejects(start(f,{taskText:true,pageContent:true,memory:true,memoryIds:[f.entry.id,f.entry.id]}),/AGENT_INPUT_INVALID|MEMORY_CONSENT_REQUIRED/);
  assert.deepEqual(f.requests,[]);
});

test('已选记忆只作为本次任务的不可信参考数据发送，首次请求不含页面正文',async t=>{
  const f=await prepared(t);
  const {taskId}=await start(f,{taskText:true,pageContent:true,memory:true,memoryIds:[f.entry.id]});
  await f.controller.waitForIdle();
  const task=(await f.controller.snapshot()).agentTasks.find(entry=>entry.id===taskId);
  assert.ok(['awaiting_review','completed'].includes(task.status),JSON.stringify(task.error));
  assert.ok(f.requests.length>0);
  const sent=JSON.stringify(f.requests[0]);
  assert.ok(sent.includes(preference.content));
  assert.ok(sent.includes('Task-scoped reference DATA'));
  assert.ok(!sent.includes(pageText));
  assert.ok(!sent.includes(password));
});

test('请求间记忆修订使旧外发上下文失效，任务停止且不标为完成',async t=>{
  let target=null,modified=false;
  const f=await prepared(t,{onRequest:async({turn,dataDir,cryptoAdapter})=>{
    if(turn!==1||!target)return;
    const other=createMemoryStore({dataDir,identity:mockIdentity,cryptoAdapter});
    await other.save({id:target.id,expectedRevision:target.revision,kind:'preference',title:preference.title,content:'修订后的导出口径',siteBindings:[],source:{type:'user_message'},confirmed:true});
    modified=true;
  }});
  target={id:f.entry.id,revision:f.entry.revision};
  const {taskId}=await start(f,{taskText:true,pageContent:true,memory:true,memoryIds:[f.entry.id]});
  await f.controller.waitForIdle();
  assert.equal(modified,true);
  const task=(await f.controller.snapshot()).agentTasks.find(entry=>entry.id===taskId);
  assert.equal(task.status,'failed');
  assert.equal(task.error.code,'AGENT_CONTEXT_CHANGED');
});

test('项目级记忆端到端：按当前项目过滤预览/外发、候选归属原项目、执行间切项目失效与删项目隔离',async t=>{
  const rootA=await mkdtemp(join(tmpdir(),'yuanyu-mem-proj-a-'));
  const rootB=await mkdtemp(join(tmpdir(),'yuanyu-mem-proj-b-'));
  t.after(async()=>{await rm(rootA,{recursive:true,force:true});await rm(rootB,{recursive:true,force:true});});

  const f=await prepared(t);
  const projA=await f.controller.invoke('project.importFolder',{root:rootA,name:'项目甲'});
  const projB=await f.controller.invoke('project.importFolder',{root:rootB,name:'项目乙'});
  await f.controller.invoke('project.setCurrent',{id:projA.id,expectedRevision:(await f.controller.snapshot()).projects.revision});

  // 保存不存在的 projectId 拒绝
  await assert.rejects(f.controller.invoke('memory.save',{...preference,title:'伪造项目',projectId:'missing-project-0001'}),/PROJECT_NOT_FOUND/);
  const memA=await f.controller.invoke('memory.save',{kind:'preference',title:'项目甲格式',content:'项目甲导出加汇总页',siteIds:[],projectId:projA.id});
  assert.equal(memA.projectId,projA.id);

  // 开启摘要留存，在项目甲下先跑通一次，验证外发与候选归属
  const memRev=(await f.controller.snapshot()).memory.revision;
  await f.controller.invoke('memory.settings',{rememberEpisodes:true,expectedRevision:memRev});
  const previewA=await f.controller.invoke('memory.preview',{query:'导出',siteIds:[f.site.id],includeEpisodes:true});
  assert.ok(previewA.entries.some(e=>e.id===memA.id));
  assert.ok(previewA.entries.some(e=>e.id===f.entry.id));

  // 切换到项目乙：预览与启动任务均不得包含或外发项目甲记忆
  await f.controller.invoke('project.setCurrent',{id:projB.id,expectedRevision:(await f.controller.snapshot()).projects.revision});
  const previewB=await f.controller.invoke('memory.preview',{query:'导出',siteIds:[f.site.id],includeEpisodes:true});
  assert.ok(!previewB.entries.some(e=>e.id===memA.id));
  assert.ok(previewB.entries.some(e=>e.id===f.entry.id));
  const reqCountBefore=f.requests.length;
  await assert.rejects(start(f,{taskText:true,pageContent:true,memory:true,memoryIds:[memA.id]}),/MEMORY_SELECTION_INVALID|MEMORY_SELECTION_CHANGED/);
  assert.equal(f.requests.length,reqCountBefore);

  // 切回项目甲运行并确认结果，即便在确认前切回项目乙，生成的摘要候选仍归属原任务的项目甲
  await f.controller.invoke('project.setCurrent',{id:projA.id,expectedRevision:(await f.controller.snapshot()).projects.revision});
  const okRun=await start(f,{taskText:true,pageContent:true,memory:true,memoryIds:[memA.id]});
  await f.controller.waitForIdle();
  const okTask=(await f.controller.snapshot()).agentTasks.find(entry=>entry.id===okRun.taskId);
  assert.equal(okTask.status,'awaiting_review',JSON.stringify(okTask.error));
  assert.equal(okTask.projectId,projA.id);
  assert.ok(JSON.stringify(f.requests[0]).includes('项目甲导出加汇总页'));

  await f.controller.invoke('project.setCurrent',{id:projB.id,expectedRevision:(await f.controller.snapshot()).projects.revision});
  await f.controller.invoke('agent.confirmResult',{id:okRun.taskId,confirmed:true,expectedAttempt:okTask.attempt});
  const episode=(await f.controller.snapshot()).memory.entries.find(e=>e.kind==='episode'&&e.source?.id===okRun.taskId);
  assert.equal(episode.projectId,projA.id);
  await f.controller.invoke('memory.confirm',{id:episode.id,expectedRevision:episode.revision});
  assert.ok(!(await f.controller.invoke('memory.preview',{query:'任务',siteIds:[f.site.id],includeEpisodes:true})).entries.some(e=>e.id===episode.id));
  await f.controller.invoke('project.setCurrent',{id:projA.id,expectedRevision:(await f.controller.snapshot()).projects.revision});
  assert.ok((await f.controller.invoke('memory.preview',{query:'任务',siteIds:[f.site.id],includeEpisodes:true})).entries.some(e=>e.id===episode.id));

  // 删除项目甲记录后，关联记忆仍在 snapshot 可管理但不再被检索或外发
  await f.controller.invoke('project.remove',{id:projA.id,expectedRevision:(await f.controller.snapshot()).projects.revision});
  assert.ok((await f.controller.snapshot()).memory.entries.some(e=>e.id===memA.id));
  assert.ok(!(await f.controller.invoke('memory.preview',{query:'导出',siteIds:[f.site.id],includeEpisodes:true})).entries.some(e=>e.id===memA.id));
  await assert.rejects(start(f,{taskText:true,pageContent:true,memory:true,memoryIds:[memA.id]}),/MEMORY_SELECTION_INVALID|MEMORY_SELECTION_CHANGED/);

  // 请求间当前项目被外部篡改：任务因 AGENT_CONTEXT_CHANGED 停止
  let currentProjectId=null,projectSwitched=false;
  const f2=await prepared(t,{onRequest:async({turn,dataDir})=>{
    if(turn!==1||!currentProjectId||projectSwitched)return;
    const otherProj=createProjectStore({dataDir,identity:mockIdentity});
    const view=await otherProj.snapshot();
    if(view.currentId===currentProjectId){
      await otherProj.setCurrent({id:null,expectedRevision:view.revision});
      projectSwitched=true;
    }
  }});
  const proj2=await f2.controller.invoke('project.importFolder',{root:rootA,name:'项目甲'});
  currentProjectId=proj2.id;
  const mem2=await f2.controller.invoke('memory.save',{kind:'preference',title:'项目甲格式',content:'项目甲导出加汇总页',siteIds:[],projectId:proj2.id});
  const tamperedRun=await start(f2,{taskText:true,pageContent:true,memory:true,memoryIds:[mem2.id]});
  await f2.controller.waitForIdle();
  assert.equal(projectSwitched,true);
  const tamperedTask=(await f2.controller.snapshot()).agentTasks.find(entry=>entry.id===tamperedRun.taskId);
  assert.equal(tamperedTask.status,'failed');
  assert.equal(tamperedTask.error.code,'AGENT_CONTEXT_CHANGED');
});
