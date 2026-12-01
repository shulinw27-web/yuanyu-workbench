import {promises as fs} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {isAccountIdentity} from '../core/identity.mjs';
import {MEMORY_KINDS,memoryFields,memoryId,memoryProjectId,memoryText,memoryBindings,memorySource,memoryExpiry,effectiveMemoryStatus,withinMemoryScope,memoryError,memoryAssert as assert} from './policy.mjs';
import {retrieveMemories} from './retriever.mjs';

const REPOSITORY=path.resolve(fileURLToPath(new URL('../..',import.meta.url)));
const MAX_BYTES=5_000_000,LOCKS=new Set();let queue=Promise.resolve();
const inside=(base,target)=>{const relative=path.relative(base,target);return !relative||!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`);};
const iso=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
async function safePath(input){
  assert(typeof input==='string'&&path.isAbsolute(input)&&!inside(REPOSITORY,path.resolve(input)),'MEMORY_UNSAFE_PATH');
  for(let current=path.resolve(input);;current=path.dirname(current)){try{assert(!(await fs.lstat(current)).isSymbolicLink(),'MEMORY_UNSAFE_PATH');}catch(error){if(error.code!=='ENOENT')throw error;}if(path.dirname(current)===current)break;}
  const suffix=[];let ancestor=path.resolve(input);
  while(true){try{const result=path.join(await fs.realpath(ancestor),...suffix);assert(!inside(REPOSITORY,result),'MEMORY_UNSAFE_PATH');return result;}catch(error){if(error.code!=='ENOENT')throw error;suffix.unshift(path.basename(ancestor));ancestor=path.dirname(ancestor);}}
}
async function readState(file){try{const stat=await fs.lstat(file);assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.size<=MAX_BYTES,'MEMORY_UNSAFE_PATH');return JSON.parse(await fs.readFile(file,'utf8'));}catch(error){if(error.code==='ENOENT')return null;if(error.code==='MEMORY_UNSAFE_PATH')throw error;throw memoryError('MEMORY_STORE_INVALID');}}
function validateState(state,owner){
  try{memoryFields(state,['schemaVersion','companyId','userId','revision','records','tombstones','restoredPaused','settings']);assert(state.schemaVersion===1&&state.companyId===owner.companyId&&state.userId===owner.userId&&Number.isSafeInteger(state.revision)&&state.revision>=1);memoryFields(state.settings,['rememberEpisodes','rememberLessons']);assert(typeof state.settings.rememberEpisodes==='boolean'&&(state.settings.rememberLessons===undefined||typeof state.settings.rememberLessons==='boolean'));assert(Array.isArray(state.records)&&state.records.length<=500&&Array.isArray(state.tombstones)&&state.tombstones.length<=1000&&Array.isArray(state.restoredPaused)&&state.restoredPaused.length<=500);const ids=new Set();for(const record of state.records){memoryFields(record,['id','revision','cipher','history']);memoryId(record.id);assert(!ids.has(record.id));ids.add(record.id);assert(Number.isSafeInteger(record.revision)&&record.revision>=1&&typeof record.cipher==='string'&&record.cipher.length>0&&record.cipher.length<=40_000&&Array.isArray(record.history)&&record.history.length<=16);let last=0;for(const version of record.history){memoryFields(version,['revision','cipher']);assert(Number.isSafeInteger(version.revision)&&version.revision>last&&version.revision<record.revision&&typeof version.cipher==='string'&&version.cipher.length>0&&version.cipher.length<=40_000);last=version.revision;}}
    for(const deleted of state.tombstones){memoryFields(deleted,['id','deletedAt']);memoryId(deleted.id);assert(iso(deleted.deletedAt)&&!ids.has(deleted.id));}assert(new Set(state.tombstones.map(t=>t.id)).size===state.tombstones.length);assert(new Set(state.restoredPaused).size===state.restoredPaused.length&&state.restoredPaused.every(id=>ids.has(id)));
  }catch{throw memoryError('MEMORY_STORE_INVALID');}
}
async function atomicWrite(file,state){const encoded=JSON.stringify(state,null,2)+'\n';assert(Buffer.byteLength(encoded)<=MAX_BYTES,'MEMORY_LIMIT');const temporary=path.join(path.dirname(file),`.memory-${randomUUID()}.tmp`);let handle;try{await safePath(file);handle=await fs.open(temporary,'wx',0o600);await handle.writeFile(encoded);await handle.sync();await handle.close();handle=null;await fs.rename(temporary,file);}finally{await handle?.close().catch(()=>{});await fs.rm(temporary,{force:true}).catch(()=>{});}}
const lockHolderImage=pid=>{try{const listing=spawnSync('tasklist',['/FI',`PID eq ${pid}`,'/FO','CSV','/NH'],{encoding:'utf8',timeout:5000});return listing.stdout?.trim().split(/\r?\n/)[0]?.match(/^"([^"]+)"/)?.[1]?.toLowerCase()??'';}catch{return '';}};
/** 存活校验：pid 存活时在 Windows 上比对映像名，防止退出进程的 PID 被系统进程复用造成永久假锁。 */
const holderAlive=async lock=>{
  let alive=true;try{process.kill(lock.pid,0);}catch(error){if(error.code==='ESRCH')alive=false;}
  if(!alive)return false;if(process.platform!=='win32')return true;
  const expected=(typeof lock.image==='string'&&lock.image.trim()!==''?lock.image:path.basename(process.execPath)).toLowerCase();
  const observed=lockHolderImage(lock.pid);return observed===''||observed===expected;
};
async function writableRoot(root){await fs.mkdir(root,{recursive:true,mode:0o700});await safePath(root);const key=process.platform==='win32'?root.toLowerCase():root;if(LOCKS.has(key))return;const lock=path.join(root,'.memory.lock'),previous=await readState(lock);if(previous){assert(Number.isSafeInteger(previous.pid)&&previous.pid>0,'MEMORY_LOCKED');assert(!await holderAlive(previous),'MEMORY_LOCKED');await fs.rm(lock);}let handle;try{handle=await fs.open(lock,'wx',0o600);await handle.writeFile(JSON.stringify({pid:process.pid,image:path.basename(process.execPath)}));await handle.sync();LOCKS.add(key);}catch(error){if(error.code==='EEXIST')throw memoryError('MEMORY_LOCKED');throw error;}finally{await handle?.close();}}

/** Only trusted main-process callers may construct this store or confirm candidates. */
export function createMemoryStore({dataDir,identity,cryptoAdapter,now=Date.now}={}){
  assert(typeof dataDir==='string'&&path.isAbsolute(dataDir)&&!inside(REPOSITORY,path.resolve(dataDir)),'MEMORY_UNSAFE_PATH');
  const mock={alice:'mock-acme',bob:'mock-acme',outsider:'mock-other'};
  assert(isAccountIdentity(identity)||identity?.provider==='mock'&&Object.hasOwn(mock,identity.userId)&&mock[identity.userId]===identity.companyId,'MEMORY_IDENTITY_INVALID');
  const owner={companyId:memoryId(identity.companyId),userId:memoryId(identity.userId)};
  assert(typeof now==='function','MEMORY_INPUT_INVALID');
  const timestamp=()=>{const value=now();assert(Number.isFinite(value)&&value>=0,'MEMORY_INPUT_INVALID');return value;};
  const available=()=>cryptoAdapter?.available?.()===true&&typeof cryptoAdapter.encrypt==='function'&&typeof cryptoAdapter.decrypt==='function';
  const requireCrypto=()=>assert(available(),'MEMORY_CRYPTO_UNAVAILABLE');
  const binding=(id,revision)=>({schemaVersion:1,...owner,id,revision});
  const validateEntry=value=>{
    memoryFields(value,['schemaVersion','companyId','userId','id','revision','kind','title','content','siteBindings','projectId','source','derivedFromIds','status','createdAt','updatedAt','verifiedAt','expiresAt']);
    assert(MEMORY_KINDS.includes(value.kind)&&['active','proposed','paused','stale','superseded'].includes(value.status),'MEMORY_STORE_INVALID');memoryText(value.title,80);memoryText(value.content,1000);memoryBindings(value.siteBindings);memoryProjectId(value.projectId);memorySource(value.source);assert(Array.isArray(value.derivedFromIds)&&value.derivedFromIds.length<=10&&new Set(value.derivedFromIds).size===value.derivedFromIds.length&&value.derivedFromIds.every(memoryId),'MEMORY_STORE_INVALID');assert(iso(value.createdAt)&&iso(value.updatedAt)&&(value.verifiedAt===null||iso(value.verifiedAt))&&(value.expiresAt===null||iso(value.expiresAt)),'MEMORY_STORE_INVALID');return value;
  };
  const decode=async record=>{requireCrypto();try{const value=JSON.parse(await cryptoAdapter.decrypt(record.cipher));for(const [key,expected]of Object.entries(binding(record.id,record.revision)))assert(value[key]===expected,'MEMORY_BINDING_MISMATCH');return validateEntry(value);}catch(error){if(error.code==='MEMORY_BINDING_MISMATCH')throw error;throw memoryError('MEMORY_DECRYPT_FAILED');}};
  const encode=async value=>{requireCrypto();validateEntry(value);try{const cipher=await cryptoAdapter.encrypt(JSON.stringify(value));assert(typeof cipher==='string'&&cipher.length>0&&cipher.length<=40_000);return cipher;}catch{throw memoryError('MEMORY_ENCRYPT_FAILED');}};
  const view=(value,state)=>{const {schemaVersion,companyId,userId,...entry}=value;return structuredClone({...entry,projectId:entry.projectId??null,status:effectiveMemoryStatus(entry,timestamp(),state.restoredPaused.includes(entry.id)),restored:state.restoredPaused.includes(entry.id)});};
  const operation=callback=>{const pending=queue.then(async()=>{const root=await safePath(dataDir),file=path.join(root,'memory',owner.companyId,owner.userId,'state.json');await safePath(file);const state=await readState(file)??{schemaVersion:1,...owner,revision:1,records:[],tombstones:[],restoredPaused:[],settings:{rememberEpisodes:false}};validateState(state,owner);const commit=async()=>{requireCrypto();await writableRoot(root);await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});await safePath(file);state.revision++;validateState(state,owner);await atomicWrite(file,state);};return callback(state,commit);});queue=pending.catch(()=>{});return pending;};
  const entries=async state=>Promise.all(state.records.map(decode));
  const visible=(values,state)=>{const result=values.map(value=>view(value,state)),byId=new Map(result.map(value=>[value.id,value]));for(let pass=0;pass<values.length;pass++){let changed=false;for(const value of result)if(value.status==='active'&&value.derivedFromIds.some(id=>byId.get(id)?.status!=='active')){value.status='stale';changed=true;}if(!changed)break;}return result;};
  const find=(state,id)=>{memoryId(id);const record=state.records.find(entry=>entry.id===id);assert(record,'MEMORY_NOT_FOUND');return record;};
  const cas=(record,revision)=>assert(Number.isSafeInteger(revision)&&record.revision===revision,'MEMORY_VERSION_CONFLICT');
  const erase=(state,values,initial)=>{const removed=new Set(initial);let added=true;while(added){added=false;for(const value of values)if(!removed.has(value.id)&&value.derivedFromIds.some(id=>removed.has(id))){removed.add(value.id);added=true;}}const deletedAt=new Date(timestamp()).toISOString();state.records=state.records.filter(record=>!removed.has(record.id));state.restoredPaused=state.restoredPaused.filter(id=>!removed.has(id));state.tombstones=[...state.tombstones,...[...removed].map(id=>({id,deletedAt}))].slice(-1000);return [...removed];};
  const prune=async(state,commit,values)=>{const expired=values.filter(value=>value.expiresAt&&Date.parse(value.expiresAt)<=timestamp()&&(value.status==='proposed'||value.kind==='episode'));if(expired.length){erase(state,values,expired.map(value=>value.id));await commit();return values.filter(value=>state.records.some(record=>record.id===value.id));}return values;};
  const settings=state=>({rememberLessons:false,...state.settings});
  const snapshot=()=>operation(async(state,commit)=>{if(!available())return {revision:state.revision,available:false,settings:settings(state),entries:[]};const values=await prune(state,commit,await entries(state));return {revision:state.revision,available:true,settings:settings(state),entries:visible(values,state)};});
  return Object.freeze({
    snapshot,list:snapshot,
    getRevision:()=>operation(state=>state.revision),
    save:input=>operation(async(state,commit)=>{
      requireCrypto();memoryFields(input,['id','kind','title','content','siteBindings','projectId','expiresAt','source','expectedRevision','confirmed','derivedFromIds']);assert(MEMORY_KINDS.includes(input.kind));assert(input.confirmed===undefined||typeof input.confirmed==='boolean');const confirmed=input.confirmed===true;
      const values=await entries(state),record=input.id===undefined?null:find(state,input.id),previous=record?values.find(value=>value.id===record.id):null;if(record)cas(record,input.expectedRevision);else assert(input.expectedRevision===undefined);
      const scope=memoryBindings(input.siteBindings),projectId=memoryProjectId(input.projectId),source=memorySource(input.source);assert(input.kind!=='knowledge'||scope.length>0,'MEMORY_SCOPE_REQUIRED');
      const derivedFromIds=input.derivedFromIds??[];assert(Array.isArray(derivedFromIds)&&derivedFromIds.length<=10&&new Set(derivedFromIds).size===derivedFromIds.length);const current=visible(values,state);for(const id of derivedFromIds){memoryId(id);const origin=current.find(value=>value.id===id);assert(id!==record?.id&&origin?.status==='active','MEMORY_SOURCE_UNAVAILABLE');assert(withinMemoryScope(origin,scope,projectId),'MEMORY_SOURCE_SCOPE');}
      if(record){const descendants=new Set([record.id]);let added=true;while(added){added=false;for(const value of values)if(!descendants.has(value.id)&&value.derivedFromIds.some(id=>descendants.has(id))){descendants.add(value.id);added=true;}}assert(!derivedFromIds.some(id=>descendants.has(id)),'MEMORY_SOURCE_CYCLE');}
      const instant=timestamp(),at=new Date(instant).toISOString(),id=record?.id??randomUUID();assert(record||state.records.length<500,'MEMORY_LIMIT');
      const value={...binding(id,(record?.revision??0)+1),kind:input.kind,title:memoryText(input.title,80),content:memoryText(input.content,1000),siteBindings:scope,projectId,source,derivedFromIds:[...derivedFromIds],status:confirmed?'active':'proposed',createdAt:previous?.createdAt??at,updatedAt:at,verifiedAt:confirmed?at:null,expiresAt:memoryExpiry({kind:input.kind,confirmed,expiresAt:input.expiresAt,timestamp:instant})};
      const history=record?[...record.history,{revision:record.revision,cipher:await encode({...previous,status:'superseded'})}].slice(-16):[];
      const next={id,revision:value.revision,cipher:await encode(value),history};if(record){state.records[state.records.indexOf(record)]=next;state.restoredPaused=state.restoredPaused.filter(entry=>entry!==id);for(const dependent of values.filter(entry=>entry.derivedFromIds.includes(id))){const target=find(state,dependent.id);target.cipher=await encode({...dependent,status:'stale'});}}else state.records.push(next);
      await commit();return view(value,state);
    }),
    setEnabled:input=>operation(async(state,commit)=>{requireCrypto();memoryFields(input,['id','enabled','expectedRevision']);assert(typeof input.enabled==='boolean');const record=find(state,input.id);cas(record,input.expectedRevision);const previous=await decode(record);if(input.enabled){const current=visible(await entries(state),state);assert(previous.derivedFromIds.every(id=>current.some(value=>value.id===id&&value.status==='active')),'MEMORY_SOURCE_UNAVAILABLE');}assert(!input.enabled||['active','paused'].includes(previous.status),'MEMORY_CONFIRM_REQUIRED');assert(!input.enabled||!previous.expiresAt||Date.parse(previous.expiresAt)>timestamp(),'MEMORY_EXPIRED');assert(!input.enabled||visible(await entries(state),state).find(value=>value.id===record.id)?.status!=='stale','MEMORY_SOURCE_UNAVAILABLE');const value={...previous,revision:record.revision+1,status:input.enabled?'active':'paused',updatedAt:new Date(timestamp()).toISOString(),verifiedAt:input.enabled?new Date(timestamp()).toISOString():previous.verifiedAt};record.history=[...record.history,{revision:record.revision,cipher:await encode({...previous,status:'superseded'})}].slice(-16);record.revision=value.revision;record.cipher=await encode(value);state.restoredPaused=state.restoredPaused.filter(id=>id!==value.id);await commit();return view(value,state);}),
    confirm:input=>operation(async(state,commit)=>{requireCrypto();memoryFields(input,['id','expectedRevision']);const record=find(state,input.id);cas(record,input.expectedRevision);const previous=await decode(record),at=timestamp(),current=visible(await entries(state),state);assert(previous.derivedFromIds.every(id=>current.some(value=>value.id===id&&value.status==='active')),'MEMORY_SOURCE_UNAVAILABLE');const value={...previous,revision:record.revision+1,status:'active',updatedAt:new Date(at).toISOString(),verifiedAt:new Date(at).toISOString(),expiresAt:memoryExpiry({kind:previous.kind,confirmed:true,timestamp:at})};record.history=[...record.history,{revision:record.revision,cipher:await encode({...previous,status:'superseded'})}].slice(-16);record.revision=value.revision;record.cipher=await encode(value);state.restoredPaused=state.restoredPaused.filter(id=>id!==value.id);await commit();return view(value,state);}),
    forget:input=>operation(async(state,commit)=>{requireCrypto();memoryFields(input,['id','expectedRevision']);const record=find(state,input.id);cas(record,input.expectedRevision);const removed=erase(state,await entries(state),[record.id]);await commit();return {forgotten:true,id:record.id,removed,revision:state.revision};}),
    updateSettings:input=>operation(async(state,commit)=>{memoryFields(input,['rememberEpisodes','rememberLessons','expectedRevision']);
      assert(input.rememberEpisodes===undefined||typeof input.rememberEpisodes==='boolean');assert(input.rememberLessons===undefined||typeof input.rememberLessons==='boolean');
      assert(input.rememberEpisodes!==undefined||input.rememberLessons!==undefined,'MEMORY_INPUT_INVALID');
      if(input.expectedRevision!==undefined)assert(input.expectedRevision===state.revision,'MEMORY_VERSION_CONFLICT');
      if(input.rememberEpisodes!==undefined)state.settings.rememberEpisodes=input.rememberEpisodes;
      if(input.rememberLessons!==undefined)state.settings.rememberLessons=input.rememberLessons;
      await commit();return {revision:state.revision,settings:settings(state)};}),
    retrieve:input=>operation(async(state,commit)=>{memoryFields(input,['query','siteBindings','projectId','includeEpisodes','ids']);if(!available()){assert(!input.ids?.length,'MEMORY_CRYPTO_UNAVAILABLE');return {revision:state.revision,entries:[],estimatedTokens:0};}const values=await prune(state,commit,await entries(state));return {revision:state.revision,...retrieveMemories({entries:visible(values,state),query:input.query,siteBindings:input.siteBindings??[],projectId:input.projectId??null,includeEpisodes:input.includeEpisodes===true&&state.settings.rememberEpisodes,ids:input.ids,now:timestamp()})};}),
    diff:input=>operation(async state=>{
      requireCrypto();memoryFields(input,['id','expectedRevision']);
      const record=find(state,input.id);if(input.expectedRevision!==undefined)cas(record,input.expectedRevision);
      const current=await decode(record);
      const preview=value=>({title:memoryText(value.title,80),content:memoryText(value.content,1000),verifiedAt:value.verifiedAt,expiresAt:value.expiresAt});
      const history=[];
      for(const version of [...record.history].slice(-2).reverse()){
        let value;try{value=JSON.parse(await cryptoAdapter.decrypt(version.cipher));}catch{throw memoryError('MEMORY_DECRYPT_FAILED');}
        for(const [key,expected]of Object.entries(binding(record.id,version.revision)))assert(value[key]===expected,'MEMORY_BINDING_MISMATCH');
        validateEntry(value);
        history.push({revision:version.revision,status:value.status,updatedAt:value.updatedAt,...preview(value)});
      }
      return {id:record.id,revision:record.revision,kind:current.kind,status:effectiveMemoryStatus(current,timestamp(),state.restoredPaused.includes(record.id)),current:preview(current),history};
    })
  });
}

/** Restore preparation only: never decrypt, enable, or execute a restored memory. */
export async function pauseRestoredMemory({file}){
  await safePath(file);const state=await readState(file);assert(state,'MEMORY_STORE_INVALID');validateState(state,{companyId:state.companyId,userId:state.userId});state.restoredPaused=state.records.map(record=>record.id);state.revision++;await atomicWrite(file,state);return {paused:state.records.length};
}
