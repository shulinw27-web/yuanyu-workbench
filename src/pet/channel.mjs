// 宠物窄通道：宠物窗只能通过这里请求少数几个动作。
// 主进程按字段白名单重建请求，多余字段一律丢弃；同意项必须由宠物窗显式给出。

const FIELDS = Object.freeze({
  'agent.start': Object.freeze(['goal', 'siteIds', 'mode', 'consent']),
  'agent.cancel': Object.freeze(['id']),
  'agent.resume': Object.freeze(['id', 'consent']),
  'agent.confirmResult': Object.freeze(['id', 'confirmed', 'expectedAttempt']),
});

export const PET_REQUESTS = Object.freeze([...Object.keys(FIELDS), 'panel.open']);

function refuse(code, message) {
  const error = new Error(message);
  error.code = code;
  error.petOrigin = true;
  return error;
}

export function petRequest(action, payload) {
  if (typeof action !== 'string' || !PET_REQUESTS.includes(action)) throw refuse('PET_ACTION_DENIED', '宠物通道不提供该操作。');
  if (action === 'panel.open') return { action, payload: Object.freeze({}) };
  const input = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  const out = {};
  for (const key of FIELDS[action]) if (input[key] !== undefined) out[key] = structuredClone(input[key]);
  if (action === 'agent.start') {
    if (typeof out.goal !== 'string' || !out.goal.trim() || out.goal.length > 2000) throw refuse('AGENT_CONFIG_INVALID', '请先告诉我任务内容。');
    if (!['mock_browser', 'compatible_browser'].includes(out.mode)) throw refuse('AGENT_CONFIG_INVALID', '请选择执行方式。');
    if (!Array.isArray(out.siteIds) || !out.siteIds.length || out.siteIds.length > 3 || out.siteIds.some(id => typeof id !== 'string' || !id || id.length > 120)) throw refuse('AGENT_CONFIG_INVALID', '请选择 1 到 3 个站点。');
  }
  if (action === 'agent.start' || action === 'agent.resume') out.consent = consentFor(out.mode, out.consent, action);
  return { action, payload: out };
}

function consentFor(mode, consent, action) {
  const given = consent && typeof consent === 'object' ? consent : {};
  if (mode === 'mock_browser' && action === 'agent.start') return { taskText: true, pageContent: true };
  if (given.taskText !== true || given.pageContent !== true) throw refuse('PAGE_CONTENT_CONSENT_REQUIRED', '需要你同意把任务内容和页面内容发给自己配置的模型。');
  return { taskText: true, pageContent: true };
}
