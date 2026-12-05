import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { ipcMain, globalShortcut, screen } from 'electron';
import { createController, safeError } from '../src/controller.mjs';
import { attachPet } from '../src/pet/desktop.mjs';
import { createTrustTable } from '../src/core/trusted-windows.mjs';

const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const site={id:'pet-smoke-site',label:'宠物演练站点',origin:'http://127.0.0.1:15399',url:'http://127.0.0.1:15399/'};

export async function runPetSmoke({BrowserWindow,cryptoAdapter,systems,dataDir}) {
  console.log('SMOKE: pet window, narrow channel and on-demand panel');
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function until(expression,win,label){for(let i=0;i<150;i++){if(await win.webContents.executeJavaScript(expression))return;await sleep(100);}throw new Error(`UI_CONDITION_TIMEOUT: ${label}`);}
  const trusted=createTrustTable();
  // 独立数据目录：前面的冒烟阶段在根目录注册过站点，不能混进宠物断言。
  const privateDir=await mkdtemp(join(dataDir,'pet-smoke-'));
  const controller=await createController({dataDir:privateDir,cryptoAdapter,systems,BrowserWindow,browserShow:false,builtinSites:[site]});
  let pet=null,panel=null;
  ipcMain.handle('workbench:invoke',async(event,action,payload)=>{
    if(!trusted.accepts(event))return {ok:false,error:{code:'IPC_DENIED',message:'请求来源不受信任。'}};
    try{return {ok:true,data:await controller.invoke(action,payload)};}catch(error){return {ok:false,error:safeError(error)};}
  });
  try {
    let panelOpens=0;
    const openPanel=async()=>{
      panelOpens+=1;
      if(panel&&!panel.isDestroyed())return;
      panel=new BrowserWindow({show:false,width:1280,height:800,webPreferences:{preload:join(root,'src','preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true}});
      const url=pathToFileURL(join(root,'src','ui','index.html')).href;
      const forget=trusted.register(panel.webContents,url);
      panel.once('closed',()=>{forget();panel=null;});
      try{await panel.loadURL(url);}catch(error){if(panel&&!panel.isDestroyed())throw error;}
    };
    pet=await attachPet({controller,safeError,onOpenPanel:openPanel});
    const win=pet.window();
    assert.equal(win.isAlwaysOnTop(),true,'宠物窗必须置顶');
    assert.equal(win.isResizable(),false);
    pet.push(await controller.snapshot());
    await until(`!document.querySelector('#bubble').hidden && document.body.dataset.mood==='idle'`,win,'pet idle');

    const bridge=await win.webContents.executeJavaScript(`({workbench:typeof window.workbench,keys:Object.keys(window.pet).sort(),csp:document.querySelector('meta[http-equiv]').content})`);
    assert.equal(bridge.workbench,'undefined','宠物窗不得暴露工作台全量桥');
    assert.deepEqual(bridge.keys,['hit','invoke','onUpdate']);
    assert.ok(bridge.csp.includes("connect-src 'none'") && bridge.csp.includes("script-src 'self'"));

    const line=await win.webContents.executeJavaScript(`document.querySelector('#bubble-line').textContent`);
    assert.equal(line,'有什么要交给我？');
    const denied=await win.webContents.executeJavaScript(`window.pet.invoke('site.register',{id:'x'}).then(result=>result.error)`);
    assert.equal(denied.code,'PET_ACTION_DENIED');
    const noConsent=await win.webContents.executeJavaScript(`window.pet.invoke('agent.start',{goal:'整理月报',siteIds:['${site.id}'],mode:'compatible_browser',consent:{taskText:true}}).then(result=>result.error)`);
    assert.equal(noConsent.code,'PAGE_CONTENT_CONSENT_REQUIRED');
    const noSites=await win.webContents.executeJavaScript(`window.pet.invoke('agent.start',{goal:'整理月报',siteIds:[],mode:'mock_browser'}).then(result=>result.error)`);
    assert.equal(noSites.code,'AGENT_CONFIG_INVALID');
    const missing=await win.webContents.executeJavaScript(`window.pet.invoke('agent.cancel',{id:'missing-task'}).then(result=>result.error)`);
    assert.match(missing.code,/^[A-Z][A-Z0-9_]+$/,'白名单动作应触达控制器并返回其错误码');
    assert.equal((await controller.snapshot()).agentTasks.length,0,'被拒绝的请求不得留下任务');

    await win.webContents.executeJavaScript(`document.querySelector('#creature').click()`);
    await until(`!document.querySelector('#task').hidden`,win,'task form');
    const form=await win.webContents.executeJavaScript(`({sites:[...document.querySelectorAll('#task-sites input')].map(input=>input.value),labels:document.querySelector('#task-sites').textContent.trim(),consents:!document.querySelector('#task-consents').hidden})`);
    assert.deepEqual(form.sites,[site.id]);
    assert.equal(form.labels,site.label);
    assert.equal(form.consents,true,'真实站点方式必须显示两项同意');
    await win.webContents.executeJavaScript(`document.querySelector('#task-mode').value='mock_browser';document.querySelector('#task-mode').dispatchEvent(new Event('change'))`);
    assert.equal(await win.webContents.executeJavaScript(`document.querySelector('#task-consents').hidden`),true);
    await win.webContents.executeJavaScript(`document.querySelector('#task').requestSubmit()`);
    const notice=await win.webContents.executeJavaScript(`document.querySelector('#task-notice').textContent`);
    assert.equal(notice,'先告诉我要做什么。');
    await win.webContents.executeJavaScript(`window.pet.hit(false);window.pet.hit(true)`);

    const opened=await win.webContents.executeJavaScript(`window.pet.invoke('panel.open')`);
    assert.deepEqual(opened,{ok:true,data:{opened:true}});
    assert.equal(panelOpens,1);
    await until(`document.title.includes('元域') && typeof window.workbench?.invoke==='function'`,panel,'panel bridge');
    const panelResult=await panel.webContents.executeJavaScript(`window.workbench.invoke('snapshot').then(result=>({ok:result.ok,runs:Array.isArray(result.data.runs),sites:result.data.agentSites.map(site=>site.id)}))`);
    assert.deepEqual(panelResult,{ok:true,runs:true,sites:[site.id]},'详情面板经可信窗口表仍可用全量通道');
    await mkdir(join(root,'output','screenshots'),{recursive:true});
    const {writeFile}=await import('node:fs/promises');
    await writeFile(join(root,'output','screenshots','pet-panel.png'),(await panel.webContents.capturePage()).toPNG());
    await writeFile(join(root,'output','screenshots','pet-window.png'),(await win.webContents.capturePage()).toPNG());

    // 状态变化：同一签名不重复开口，新签名才更新气泡。
    pet.push(await controller.snapshot());
    await win.webContents.executeJavaScript(`document.querySelector('#bubble').hidden=true`);
    pet.push(await controller.snapshot());
    assert.equal(await win.webContents.executeJavaScript(`document.querySelector('#bubble').hidden`),true,'签名未变不得再次开口');
    pet.push({busy:true,agentTasks:[]});
    await until(`document.body.dataset.mood==='think' && document.querySelector('#bubble-line').textContent==='在想怎么做…'`,win,'think');

    assert.equal(trusted.size,1,'详情面板在可信窗口表内');
    panel.destroy();await sleep(50);
    assert.equal(trusted.size,0,'面板关闭后从可信窗口表注销');

    // 快捷键与可见性：托盘与快捷键走同一条切换路径；用户手动隐藏优先。
    const hotkey=pet.hotkey();
    assert.ok(hotkey===null||hotkey==='CommandOrControl+Alt+P','快捷键要么注册成功要么明确为空');
    if(hotkey)assert.equal(globalShortcut.isRegistered(hotkey),true,'快捷键已注册');
    assert.equal(pet.toggle(),false,'手动隐藏');
    assert.equal(win.isVisible(),false);
    assert.deepEqual(pet.state(),{visible:false,userHidden:true,autoHidden:false});
    assert.equal(pet.toggle(),true,'手动显示');
    assert.equal(win.isVisible(),true);

    // 显示器变化兜底：窗口被挪到屏幕外时拉回可见工作区，已在里面则不动。
    win.setBounds({x:-4000,y:-4000,width:340,height:420});
    assert.equal(pet.keepInView(),true,'越界时必须拉回');
    const area=screen.getDisplayMatching(win.getBounds()).workArea;
    const bounds=win.getBounds();
    assert.ok(bounds.x>=area.x&&bounds.y>=area.y&&bounds.x+bounds.width<=area.x+area.width&&bounds.y+bounds.height<=area.y+area.height,'宠物必须落在可见工作区内');
    assert.equal(pet.keepInView(),false,'已在工作区内则不再移动');

    // 全屏自动隐藏接缝：注入假探测（盖满所有屏幕的矩形），验证隐藏、恢复与用户优先。
    await pet.close();pet=null;
    let covered=false;
    const probe=async()=>covered?screen.getAllDisplays().map(display=>display.bounds):[];
    pet=await attachPet({controller,safeError,onOpenPanel:openPanel,tray:false,hotkey:null,fullscreenProbe:probe,pollMs:50});
    const win2=pet.window();
    const waitVisible=async(expected,label)=>{for(let i=0;i<120;i++){if(win2.isVisible()===expected)return;await sleep(50);}throw new Error(`UI_CONDITION_TIMEOUT: ${label}`);};
    await waitVisible(true,'第二只宠物显示');
    covered=true;
    await waitVisible(false,'全屏时自动隐藏');
    assert.equal(pet.state().autoHidden,true);
    assert.equal(pet.toggle(),true,'全屏期间用户手动显示优先');
    await sleep(250);
    assert.equal(win2.isVisible(),true,'手动显示后这一轮全屏不得再次自动隐藏');
    covered=false;await sleep(250);
    covered=true;
    await waitVisible(false,'全屏结束后再次命中应重新隐藏');
    covered=false;
    await waitVisible(true,'全屏结束自动恢复');
    console.log('PASS 宠物：透明置顶窗、独立窄桥、白名单拒绝与同意校验、详情面板按需召唤并复用全量通道、关键节点才开口、快捷键与手动隐藏优先、越界拉回工作区、全屏自动隐藏接缝。');
  } finally {
    ipcMain.removeHandler('workbench:invoke');
    await pet?.close();
    if(panel&&!panel.isDestroyed())panel.destroy();
    await controller.close();
  }
}
