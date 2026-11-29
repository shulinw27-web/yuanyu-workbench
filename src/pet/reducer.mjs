// 宠物状态归约：一份控制器快照 → 心情 / 台词 / 可用动作 / 签名。
// 纯函数，不读写任何状态；宠物窗只拿到这里的输出，不拿全量快照。

export const PET_MOODS = Object.freeze(['idle', 'think', 'work', 'ask', 'done', 'oops']);

// 越大越优先：等你处理 > 正在执行 > 启动规划 > 没走通 > 已完成 > 空闲。
const RANK = Object.freeze({ ask: 60, work: 50, think: 40, oops: 30, done: 20, idle: 0 });
const ACTIVE_STEPS = new Set(['pending', 'planning', 'running', 'executing']);
const FINISHED = new Set(['completed', 'failed', 'cancelled', 'interrupted']);
const MAX_LINE = 80;

const objects = list => (Array.isArray(list) ? list.filter(item => item && typeof item === 'object') : []);
const text = value => (typeof value === 'string' ? value.trim() : '');

function clip(value) {
  const raw = text(value);
  return raw.length > MAX_LINE ? `${raw.slice(0, MAX_LINE - 1)}…` : raw;
}

function title(task) {
  const goal = clip(task.goal);
  return goal ? `「${goal}」` : '这个任务';
}

function activeStep(task) {
  const steps = Array.isArray(task.steps) ? task.steps : [];
  const index = steps.findIndex(step => step && ACTIVE_STEPS.has(step.status));
  if (index < 0) return null;
  return { index, total: steps.length, label: text(steps[index].label), id: steps[index].id ?? index };
}

function newest(candidates) {
  let best = null;
  for (const item of candidates) {
    if (!best || item.rank > best.rank || (item.rank === best.rank && (item.time || '') > (best.time || ''))) best = item;
  }
  return best;
}

export function reducePet(snapshot) {
  const state = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const candidates = [];

  const demo = state.demonstration;
  if (demo && typeof demo === 'object' && demo.taskId) {
    if (demo.status === 'awaiting_user') {
      candidates.push({ mood: 'ask', rank: RANK.ask, time: '', signature: `demo:${demo.taskId}:awaiting_user`, line: '示范遇到登录，需要你在浏览器里接手。', actions: ['details', 'cancel'], cancelId: demo.taskId });
    } else {
      candidates.push({ mood: 'work', rank: RANK.work, time: '', signature: `demo:${demo.taskId}:recording`, line: '正在看你的示范，慢慢来。', actions: ['cancel'], cancelId: demo.taskId });
    }
  }

  for (const task of objects(state.agentTasks)) {
    const time = text(task.updatedAt);
    if (task.status === 'running') {
      const step = activeStep(task);
      const doing = step ? `正在做第 ${step.index + 1}/${step.total} 步${step.label ? `：${clip(step.label)}` : ''}` : '正在准备…';
      candidates.push({ mood: 'work', rank: RANK.work, time, signature: `task:${task.id}:step:${step?.id ?? 'start'}`, line: `${title(task)}${doing}`, actions: ['cancel'], cancelId: task.id });
    } else if (task.status === 'awaiting_review') {
      candidates.push({ mood: 'ask', rank: RANK.ask, time, signature: `task:${task.id}:review:${task.attempt ?? ''}`, line: `${title(task)}做完了，等你核对。`, actions: ['review', 'details'], review: Object.freeze({ taskId: task.id, attempt: task.attempt ?? null }) });
    } else if (task.status === 'awaiting_user') {
      candidates.push({ mood: 'ask', rank: RANK.ask, time, signature: `task:${task.id}:user`, line: `${title(task)}有一步需要你接手浏览器。`, actions: ['details', 'cancel'], cancelId: task.id });
    } else if (FINISHED.has(task.status)) {
      const reason = clip(task.error?.message || task.message);
      if (task.status === 'completed') candidates.push({ mood: 'done', rank: RANK.done, time, signature: `task:${task.id}:done`, line: `${title(task)}完成了。`, actions: ['details'] });
      else if (task.status === 'cancelled') candidates.push({ mood: 'oops', rank: RANK.oops, time, signature: `task:${task.id}:cancelled`, line: `${title(task)}已取消。`, actions: ['details'] });
      else candidates.push({ mood: 'oops', rank: RANK.oops, time, signature: `task:${task.id}:${task.status}`, line: `${title(task)}没走通${reason ? `：${reason}` : '。'}`, actions: ['details'] });
    }
  }

  // 传统月报由面板启动与取消，宠物只旁观。
  const run = objects(state.runs).find(item => item.status === 'running');
  if (run) candidates.push({ mood: 'work', rank: RANK.work, time: text(run.updatedAt), signature: `run:${run.id}`, line: `正在整理 ${text(run.month)} 月报…`, actions: ['details'] });
  if (state.busy && !candidates.some(item => item.mood === 'work' || item.mood === 'ask')) candidates.push({ mood: 'think', rank: RANK.think, time: '', signature: 'think', line: '在想怎么做…', actions: [] });

  const picked = newest(candidates);
  if (!picked) {
    const missingSites = Array.isArray(state.agentSites) && state.agentSites.length === 0;
    return Object.freeze({ mood: 'idle', signature: missingSites ? 'idle:no-sites' : 'idle', line: missingSites ? '还没有可用的站点，点我打开设置。' : '有什么要交给我？', actions: Object.freeze(missingSites ? ['details'] : []) });
  }
  const { rank, time, ...rest } = picked;
  return Object.freeze({ ...rest, actions: Object.freeze(picked.actions) });
}
