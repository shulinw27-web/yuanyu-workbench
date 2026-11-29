import { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, screen } from 'electron';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { reducePet } from './reducer.mjs';
import { petRequest } from './channel.mjs';
import { createTrustTable } from '../core/trusted-windows.mjs';
import { isSameFileUrl } from '../core/file-url.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SIZE = Object.freeze({ width: 340, height: 420 });
const IDLE = Object.freeze({ mood: 'idle', signature: 'idle', line: '有什么要交给我？', actions: Object.freeze([]) });

// 宠物窗只拿到归约后的状态与站点名单，不拿全量快照。
function petView(snapshot) {
  const sites = (Array.isArray(snapshot?.agentSites) ? snapshot.agentSites : [])
    .filter(site => site && typeof site.id === 'string')
    .map(({ id, label }) => ({ id, label: typeof label === 'string' ? label : id }));
  let pet;
  try { pet = reducePet(snapshot); } catch { pet = IDLE; }
  return { pet, sites };
}

function trayImage() {
  const size = 16;
  const buffer = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = x - 7.5;
      const dy = y - 7.5;
      if (dx * dx + dy * dy > 36) continue;
      const offset = (y * size + x) * 4;
      buffer[offset] = 0x6e;
      buffer[offset + 1] = 0x9e;
      buffer[offset + 2] = 0x1d;
      buffer[offset + 3] = 255;
    }
  }
  return nativeImage.createFromBitmap(buffer, { width: size, height: size });
}

export async function attachPet({ controller, onOpenPanel = async () => {}, safeError, show = true, tray: withTray = true }) {
  const url = pathToFileURL(join(here, '..', 'ui', 'pet.html')).href;
  const trust = createTrustTable();
  let win = null;
  let trayIcon = null;

  const place = () => {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    win.setBounds({ x: Math.max(area.x, area.x + area.width - SIZE.width - 24), y: Math.max(area.y, area.y + area.height - SIZE.height - 24), width: SIZE.width, height: SIZE.height });
  };

  win = new BrowserWindow({
    width: SIZE.width, height: SIZE.height, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
    alwaysOnTop: true, skipTaskbar: true, hasShadow: false, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
    title: '元域宠物',
    webPreferences: { preload: join(here, '..', 'preload-pet.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
  });
  const forget = trust.register(win.webContents, url);
  win.once('closed', () => { forget(); win = null; });
  win.setAlwaysOnTop(true, 'floating');
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, target) => { if (!isSameFileUrl(target, url)) event.preventDefault(); });
  win.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));

  const onHit = (event, hit) => {
    if (!win || win.isDestroyed() || !trust.accepts(event)) return;
    try { win.setIgnoreMouseEvents(hit !== true, { forward: true }); } catch { /* 窗口正在关闭 */ }
  };
  ipcMain.on('pet:hit', onHit);
  ipcMain.handle('pet:invoke', async (event, action, payload) => {
    if (!trust.accepts(event)) return { ok: false, error: { code: 'IPC_DENIED', message: '请求来源不受信任。' } };
    try {
      const request = petRequest(action, payload);
      if (request.action === 'panel.open') { await onOpenPanel(); return { ok: true, data: { opened: true } }; }
      return { ok: true, data: await controller.invoke(request.action, request.payload) };
    } catch (error) {
      return { ok: false, error: error?.petOrigin ? { code: error.code, message: error.message } : safeError(error) };
    }
  });

  if (withTray) {
    try {
      trayIcon = new Tray(trayImage());
      trayIcon.setToolTip('元域宠物');
      trayIcon.setContextMenu(Menu.buildFromTemplate([
        { label: '显示 / 隐藏宠物', click: () => toggle() },
        { label: '打开详情面板', click: () => { onOpenPanel().catch(() => {}); } },
        { type: 'separator' },
        { label: '退出', click: () => app.quit() },
      ]));
      trayIcon.on('click', () => toggle());
    } catch { trayIcon = null; }
  }

  const toggle = () => {
    if (!win || win.isDestroyed()) return false;
    if (win.isVisible()) win.hide(); else { place(); win.show(); }
    return win.isVisible();
  };

  const push = snapshot => {
    if (!win || win.isDestroyed()) return;
    win.webContents.send('pet:update', petView(snapshot));
  };

  place();
  await win.loadURL(url);
  if (show && win && !win.isDestroyed()) win.show();

  return {
    push,
    toggle,
    window: () => win,
    close() {
      ipcMain.removeHandler('pet:invoke');
      ipcMain.removeListener('pet:hit', onHit);
      trayIcon?.destroy();
      trayIcon = null;
      if (win && !win.isDestroyed()) win.destroy();
      win = null;
    },
  };
}
