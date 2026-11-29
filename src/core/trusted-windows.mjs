import { isSameFileUrl } from './file-url.mjs';

// 可信窗口表：每个窗口登记“自身的 webContents + 本机页面地址”，IPC 只接受表内来源。
// 取代过去写死“必须是主窗口”的单窗口校验；登记不等于授权，授权仍由各通道的白名单决定。
export function createTrustTable() {
  const trusted = new Set();
  return Object.freeze({
    register(webContents, url) {
      const entry = { webContents, url };
      trusted.add(entry);
      return () => trusted.delete(entry);
    },
    accepts(event) {
      if (!event || !event.sender || !event.senderFrame || event.sender.isDestroyed?.()) return false;
      if (event.senderFrame !== event.sender.mainFrame) return false;
      for (const entry of trusted) {
        if (entry.webContents !== event.sender) continue;
        return isSameFileUrl(event.senderFrame.url, entry.url);
      }
      return false;
    },
    get size() { return trusted.size; },
  });
}
