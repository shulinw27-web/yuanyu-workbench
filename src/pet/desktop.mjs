import { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, screen, globalShortcut } from 'electron';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { reducePet } from './reducer.mjs';
import { petRequest } from './channel.mjs';
import { clampToWorkArea, shouldShow, createPresenceWatch } from './presence.mjs';
import { createTrustTable } from '../core/trusted-windows.mjs';
import { isSameFileUrl } from '../core/file-url.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SIZE = Object.freeze({ width: 340, height: 420 });
const IDLE = Object.freeze({ mood: 'idle', signature: 'idle', line: '有什么要交给我？', actions: Object.freeze([]) });
const HOTKEY = 'CommandOrControl+Alt+P';
const POLL_MS = 1500;
const DISPLAY_EVENTS = Object.freeze(['display-metrics-changed', 'display-added', 'display-removed']);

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

export async function attachPet({ controller, onOpenPanel = async () => {}, safeError, show = true, tray: withTray = true, hotkey = HOTKEY, fullscreenProbe = null, pollMs = POLL_MS }) {
  const url = pathToFileURL(join(here, '..', 'ui', 'pet.html')).href;
  const trust = createTrustTable();
  let win = null;
  let trayIcon = null;
  let registeredHotkey = null;
  // 可见性 = 用户手动隐藏与自动隐藏都不成立；用户手动显示优先于自动隐藏。
  let userHidden = false;
  let autoHidden = false;
  let autoMuted = false;

  const place = () => {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    win.setBounds(clampToWorkArea({ x: area.x + area.width - SIZE.width - 24, y: area.y + area.height - SIZE.height - 24, width: SIZE.width, height: SIZE.height }, area));
  };

  // 显示器分辨率或数量变化后把宠物拉回可见工作区；本来就在里面则不动。
  const keepInView = () => {
    if (!win || win.isDestroyed()) return false;
    const bounds = win.getBounds();
    const next = clampToWorkArea(bounds, screen.getDisplayMatching(bounds).workArea);
    if (next.x === bounds.x && next.y === bounds.y && next.width === bounds.width && next.height === bounds.height) return false;
    win.setBounds(next);
    return true;
  };

  const apply = () => {
    if (!win || win.isDestroyed()) return false;
    const visible = shouldShow({ userHidden, autoHidden });
    if (visible === win.isVisible()) return visible;
    if (visible) { place(); win.show(); } else win.hide();
    return visible;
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

  const toggle = () => {
    if (!win || win.isDestroyed()) return false;
    if (win.isVisible()) userHidden = true;
    else {
      userHidden = false;
      // 全屏期间用户明确要显示：这一轮全屏不再自动隐藏，等全屏结束再恢复判断。
      if (autoHidden) { autoHidden = false; autoMuted = true; }
    }
    return apply();
  };

  if (hotkey) {
    try { if (globalShortcut.register(hotkey, () => { toggle(); })) registeredHotkey = hotkey; } catch { registeredHotkey = null; }
  }

  if (withTray) {
    try {
      const hint = registeredHotkey ? `（${registeredHotkey.replace('CommandOrControl', process.platform === 'darwin' ? '⌘' : 'Ctrl')}）` : '';
      trayIcon = new Tray(trayImage());
      trayIcon.setToolTip('元域宠物');
      trayIcon.setContextMenu(Menu.buildFromTemplate([
        { label: `显示 / 隐藏宠物${hint}`, click: () => toggle() },
        { label: '打开详情面板', click: () => { onOpenPanel().catch(() => {}); } },
        { type: 'separator' },
        { label: '退出', click: () => app.quit() },
      ]));
      trayIcon.on('click', () => toggle());
    } catch { trayIcon = null; }
  }

  // 全屏自动隐藏是可选接缝：没有探测能力时完全不启用，宠物照常常驻。
  const watch = typeof fullscreenProbe === 'function' ? createPresenceWatch({
    probe: fullscreenProbe,
    getBounds: () => (win && !win.isDestroyed() ? screen.getDisplayMatching(win.getBounds()).bounds : null),
    intervalMs: pollMs,
    onChange: covered => {
      if (!covered) autoMuted = false;
      if (covered && autoMuted) return;
      autoHidden = covered;
      apply();
    },
  }) : null;

  const onDisplayChange = () => { keepInView(); };
  for (const event of DISPLAY_EVENTS) screen.on(event, onDisplayChange);

  const push = snapshot => {
    if (!win || win.isDestroyed()) return;
    win.webContents.send('pet:update', petView(snapshot));
  };

  place();
  await win.loadURL(url);
  if (show && win && !win.isDestroyed()) win.show();
  watch?.start();

  return {
    push,
    toggle,
    keepInView,
    hotkey: () => registeredHotkey,
    state: () => ({ visible: !!win && !win.isDestroyed() && win.isVisible(), userHidden, autoHidden }),
    window: () => win,
    close() {
      ipcMain.removeHandler('pet:invoke');
      ipcMain.removeListener('pet:hit', onHit);
      for (const event of DISPLAY_EVENTS) screen.removeListener(event, onDisplayChange);
      watch?.stop();
      if (registeredHotkey) {
        try { globalShortcut.unregister(registeredHotkey); } catch { /* 应用正在退出 */ }
        registeredHotkey = null;
      }
      trayIcon?.destroy();
      trayIcon = null;
      if (win && !win.isDestroyed()) win.destroy();
      win = null;
    },
  };
}
