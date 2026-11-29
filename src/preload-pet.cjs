const { contextBridge, ipcRenderer } = require('electron');
// 宠物窗的桥：只有宠物窄通道与状态订阅，不暴露工作台的全量 invoke。
contextBridge.exposeInMainWorld('pet', Object.freeze({
  invoke:(action,payload={})=>ipcRenderer.invoke('pet:invoke',action,payload),
  hit:hit=>ipcRenderer.send('pet:hit',hit===true),
  onUpdate:callback=>{
    const handler=(_event,value)=>callback(value);
    ipcRenderer.on('pet:update',handler);
    return ()=>ipcRenderer.removeListener('pet:update',handler);
  }
}));
