import { app, BrowserWindow, ipcMain, safeStorage, shell,nativeTheme,clipboard,dialog } from 'electron';
import { mkdirSync,mkdtempSync } from 'node:fs';
import { homedir,tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startMockSystems } from './mock/systems.mjs';
import {startInteractiveMockSite} from './mock/interactive-fixture.mjs';
import { createController, safeError } from './controller.mjs';
import { isSameFileUrl } from './core/file-url.mjs';
import { createTrustTable } from './core/trusted-windows.mjs';
import { attachPet } from './pet/desktop.mjs';

const here=dirname(fileURLToPath(import.meta.url));
if(process.argv.includes('--smoke'))console.log('SMOKE: initializing desktop');
const dataDir=resolve(process.argv.includes('--smoke') ? mkdtempSync(join(tmpdir(),'yuanyu-desktop-smoke-')) : process.env.YUANYU_DATA_DIR || join(process.env.LOCALAPPDATA || homedir(),process.platform==='win32'?'YuanyuWorkbench':'.yuanyu-workbench'));
mkdirSync(join(dataDir,'electron'),{recursive:true});
app.setPath('userData',join(dataDir,'electron'));
app.setName('元域个人工作台');
const cryptoAdapter={
  available:()=>safeStorage.isEncryptionAvailable() && !(process.platform==='linux' && safeStorage.getSelectedStorageBackend?.()==='basic_text'),
  encrypt:text=>safeStorage.encryptString(text).toString('base64'),
  decrypt:cipher=>safeStorage.decryptString(Buffer.from(cipher,'base64'))
};
let controller,mocks,interactiveMock,panel,pet,quitting=false;
// 可信窗口表：详情面板与宠物窗各自登记，IPC 只接受表内窗口的主框架。
const trust=createTrustTable();
const uiUrl=pathToFileURL(join(here,'ui','index.html')).href;
const denied={ok:false,error:{code:'IPC_DENIED',message:'请求来源不受信任。'}};
app.whenReady().then(async()=>{
 if(process.argv.includes('--smoke'))console.log('SMOKE: Electron ready');
 try {
  mocks=await startMockSystems(process.argv.includes('--smoke') ? {} : {ports:{procurement:15331,warehouse:15332}});
  if(process.argv.includes('--smoke')) {
    const {runDesktopSmoke}=await import('../scripts/desktop-smoke.mjs');
    await runDesktopSmoke({BrowserWindow,safeStorage,cryptoAdapter,systems:mocks.systems,dataDir});
    const {runInteractiveSmoke}=await import('../scripts/interactive-smoke.mjs');
    await runInteractiveSmoke({BrowserWindow});
    const {runAgentSmoke}=await import('../scripts/agent-smoke.mjs');
    await runAgentSmoke({BrowserWindow,cryptoAdapter,systems:mocks.systems,dataDir});
    const {runDemonstrationSmoke}=await import('../scripts/demonstration-smoke.mjs');
    await runDemonstrationSmoke({BrowserWindow,cryptoAdapter,systems:mocks.systems,dataDir});
    const {runProductUISmoke}=await import('../scripts/product-ui-smoke.mjs');
    await runProductUISmoke({BrowserWindow});
    const {runPetSmoke}=await import('../scripts/pet-smoke.mjs');
    await runPetSmoke({BrowserWindow,cryptoAdapter,systems:mocks.systems,dataDir});
    await mocks.close();app.exit(0);
  } else {
  interactiveMock=await startInteractiveMockSite({port:15333});
  // 个人开源版：不启动账号/推广服务，不接入登录注册；模型仅使用用户自己的 API 配置。
  // 桌面宠物优先：宠物窗是唯一常驻入口；原主界面降为按需召唤的详情面板，启动时不显示。
  const openPanel=async()=>{
   if(panel&&!panel.isDestroyed()){panel.show();panel.focus();return;}
   panel=new BrowserWindow({width:1420,height:940,minWidth:780,minHeight:640,show:false,backgroundColor:nativeTheme.shouldUseDarkColors?'#202020':'#ffffff',autoHideMenuBar:true,webPreferences:{preload:join(here,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true}});
   const forget=trust.register(panel.webContents,uiUrl);
   panel.once('closed',()=>{forget();panel=null;});
   panel.webContents.setWindowOpenHandler(()=>({action:'deny'}));
   panel.webContents.on('will-navigate',(event,url)=>{if(!isSameFileUrl(url,uiUrl))event.preventDefault();});
   panel.webContents.session.setPermissionRequestHandler((_webContents,_permission,callback)=>callback(false));
   try{await panel.loadURL(uiUrl);}catch(error){if(panel&&!panel.isDestroyed())throw error;}
   if(panel&&!panel.isDestroyed())panel.show();
  };
  controller=await createController({dataDir,cryptoAdapter,systems:mocks.systems,BrowserWindow,builtinSites:[interactiveMock.site],copyText:text=>clipboard.writeText(text),openPath:async path=>{const error=await shell.openPath(path);if(error)throw new Error('ARTIFACT_OPEN_FAILED');},onUpdate:snapshot=>{if(panel&&!panel.isDestroyed())panel.webContents.send('workbench:update',snapshot);pet?.push(snapshot);}});
  ipcMain.handle('workbench:invoke',async(event,action,payload)=>{
    if(!trust.accepts(event))return denied;
    try{return {ok:true,data:await controller.invoke(action,payload)};}catch(error){return {ok:false,error:safeError(error)};}
  });
  ipcMain.handle('workbench:pickDirectory',async event=>{
    if(!trust.accepts(event))return denied;
    const picked=await dialog.showOpenDialog(panel&&!panel.isDestroyed()?panel:undefined,{title:'选择项目文件夹',properties:['openDirectory','createDirectory']});
    if(picked.canceled||!picked.filePaths.length)return {ok:true,data:{cancelled:true}};
    return {ok:true,data:{cancelled:false,path:picked.filePaths[0]}};
  });
  pet=await attachPet({controller,safeError,onOpenPanel:openPanel});
  // 宠物窗是常驻入口：它关了就退出；详情面板关了只是在后台待命。
  pet.window().once('closed',()=>{if(!quitting)app.quit();});
  pet.push(await controller.snapshot());
  }
 } catch (error) {
  process.stderr.write('工作台启动或集成验证失败，请检查本机数据目录与测试报告。\n');
  if(process.argv.includes('--smoke'))process.stderr.write(String(error?.stack || error?.message || 'TEST_FAILED').replaceAll('demo123','[synthetic credential redacted]')+'\n');
  await controller?.close();await pet?.close();await interactiveMock?.close();await mocks?.close();app.exit(1);
 }
});
app.on('window-all-closed',()=>{if(!process.argv.includes('--smoke'))app.quit();});
app.on('before-quit',event=>{
  if(quitting)return;
  event.preventDefault();quitting=true;
  Promise.resolve().then(()=>controller?.close()).then(()=>pet?.close()).then(()=>interactiveMock?.close()).then(()=>mocks?.close()).finally(()=>app.exit(0));
});
