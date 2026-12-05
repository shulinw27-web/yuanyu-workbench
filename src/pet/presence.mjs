// 宠物在场判定：纯函数，不碰 Electron。
// 全屏探测是可选接缝：探测能力由调用方注入（probe 返回顶层窗口矩形数组），
// 这里只负责判断“是否盖满整块屏幕”、防抖、兜底，以及把窗口留在可见工作区内。

export const FULLSCREEN_TOLERANCE = 2;

const isBox = box => !!box && ['x', 'y', 'width', 'height'].every(key => Number.isFinite(box[key]));

// 整块屏幕被盖满才算全屏：最大化窗口只盖工作区（任务栏还在），不算。
export function coversDisplay(rect, bounds, tolerance = FULLSCREEN_TOLERANCE) {
  if (!isBox(rect) || !isBox(bounds)) return false;
  if (rect.width <= 0 || rect.height <= 0 || bounds.width <= 0 || bounds.height <= 0) return false;
  return rect.x <= bounds.x + tolerance
    && rect.y <= bounds.y + tolerance
    && rect.x + rect.width >= bounds.x + bounds.width - tolerance
    && rect.y + rect.height >= bounds.y + bounds.height - tolerance;
}

export function isDisplayCovered(rects, bounds) {
  return Array.isArray(rects) && rects.some(rect => coversDisplay(rect, bounds));
}

// 显示器变化后把宠物拉回可见工作区：尺寸尽量不动，只在越界时平移。
export function clampToWorkArea(box, area) {
  if (!isBox(box) || !isBox(area)) return box;
  const width = Math.max(1, Math.min(box.width, area.width));
  const height = Math.max(1, Math.min(box.height, area.height));
  const x = Math.min(Math.max(box.x, area.x), area.x + area.width - width);
  const y = Math.min(Math.max(box.y, area.y), area.y + area.height - height);
  return { x, y, width, height };
}

// 用户手动隐藏优先于自动隐藏；两者都为假才显示。
export function shouldShow({ userHidden = false, autoHidden = false } = {}) {
  return !userHidden && !autoHidden;
}

// 轮询探测：连续 confirmations 次命中才隐藏，一次落空就恢复。
// 探测抛错或返回非数组一律按“没全屏”处理——宁可多显示，也不要莫名其妙消失。
export function createPresenceWatch({ probe, getBounds, intervalMs = 1500, confirmations = 2, onChange = () => {} }) {
  let hits = 0;
  let autoHidden = false;
  let timer = null;
  let sampling = false;

  const apply = next => {
    if (next === autoHidden) return autoHidden;
    autoHidden = next;
    try { onChange(next); } catch { /* 回调出错不影响判定 */ }
    return autoHidden;
  };

  async function sample() {
    if (sampling || typeof probe !== 'function' || typeof getBounds !== 'function') return autoHidden;
    sampling = true;
    let covered = false;
    try { covered = isDisplayCovered(await probe(), getBounds()); } catch { covered = false; } finally { sampling = false; }
    hits = covered ? hits + 1 : 0;
    return apply(covered ? (autoHidden || hits >= Math.max(1, confirmations)) : false);
  }

  return {
    sample,
    start() {
      if (timer || typeof probe !== 'function') return;
      timer = setInterval(() => { sample(); }, Math.max(50, intervalMs));
      if (typeof timer.unref === 'function') timer.unref();
    },
    stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
    },
    state: () => ({ autoHidden, hits }),
  };
}
