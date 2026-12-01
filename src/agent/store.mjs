import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID,createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {isAccountIdentity} from '../core/identity.mjs';
import {validateTaskBudget,claimTaskBudget,beginBudgetLease,finishBudgetLease} from './budget.mjs';

const REPOSITORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ROOTS = new Map();
const COMPANIES = Object.freeze({ alice: 'mock-acme', bob: 'mock-acme', outsider: 'mock-other' });
const STATUSES = new Set(['running', 'awaiting_user', 'awaiting_review', 'interrupted', 'completed', 'failed', 'cancelled']);
const STOPPED = new Set(['awaiting_review','interrupted', 'completed', 'failed', 'cancelled']);
const MODES = new Set(['mock_browser', 'compatible_browser']);
const SECRET_TEXT = /(?:\b(?:password|passwd|secret|(?:access[_-]?|refresh[_-]?)?token|authorization|cookie|api[_-]?key|otp|mfa[_ -]?code)\s*[:=]|(?:密码|口令|验证码|访问令牌)\s*[:：=]|\bBearer\s+[a-zA-Z0-9._~-]+|\beyJ[a-zA-Z0-9_-]{12,}\.[a-zA-Z0-9_-]+\.|<\/?(?:html|body|script)\b|<!doctype)/i;
const SENSITIVE_LOCATOR = /password|passwd|secret|token|credential|authorization|cookie|username|login|email|otp|mfa|密码|口令|验证码|登录|账号|用户名|提交|删除|审批|支付|付款|保存|submit|delete|approve|pay(?:ment)?|save/i;
const now = () => new Date().toISOString();
const clone = (value) => structuredClone(value);
function fail(code, message) { throw Object.assign(new Error(message), { code }); }
function assert(value, code = 'AGENT_STORE_INVALID', message = '浏览器任务数据无法验证。') { if (!value) fail(code, message); }
function plain(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function fields(value, allowed) {
  assert(plain(value) && Object.keys(value).every((key) => allowed.includes(key)), 'AGENT_INPUT_INVALID', '浏览器任务包含不支持的字段。');
}
function text(value, max, min = 1) {
  assert(typeof value === 'string' && value.length >= min && value.length <= max && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value),
    'AGENT_INPUT_INVALID', '浏览器任务文字格式无效。');
  assert(!SECRET_TEXT.test(value), 'AGENT_SENSITIVE_DATA', '任务与模板不能保存凭据、令牌或原始网页。');
  return value;
}
function identifier(value) {
  assert(typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(value), 'AGENT_INPUT_INVALID', '浏览器任务标识无效。');
  return value;
}
function within(parent, target) {
  const relative = path.relative(parent, target);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}
function identityView(identity) {
  fields(identity, ['companyId', 'userId', 'displayName', 'provider']);
  assert(isAccountIdentity(identity) || identity.provider === 'mock' && Object.hasOwn(COMPANIES, identity.userId) && COMPANIES[identity.userId] === identity.companyId,
    'INVALID_IDENTITY', '仅允许已配置的 Mock 演示身份。');
  return Object.freeze({ companyId: identity.companyId, userId: identity.userId,
    displayName: text(identity.displayName, 80), provider: identity.provider });
}

function bindings(input, mode) {
  assert(Array.isArray(input) && input.length > 0 && input.length <= 12, 'AGENT_BINDINGS_INVALID', '请绑定有限的已验证站点。');
  const result = input.map((entry) => {
    fields(entry, ['id', 'origin', 'revision']);
    identifier(entry.id);
    assert(Number.isSafeInteger(entry.revision) && entry.revision >= 1, 'AGENT_BINDINGS_INVALID', '站点版本无效。');
    let url;
    try { url = new URL(entry.origin); } catch { fail('AGENT_BINDINGS_INVALID', '站点来源无效。'); }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    assert(url.origin === entry.origin && !url.username && !url.password
      && (url.protocol === 'https:' || (mode === 'mock_browser' && loopback && url.protocol === 'http:')),
    'AGENT_BINDINGS_INVALID', '仅允许精确 HTTPS 来源或本机 Mock 来源。');
    return { id: entry.id, origin: url.origin, revision: entry.revision };
  });
  assert(new Set(result.map((entry) => entry.id)).size === result.length, 'AGENT_BINDINGS_INVALID', '任务站点不能重复。');
  return result;
}

function steps(input) {
  assert(Array.isArray(input) && input.length <= 100, 'AGENT_INPUT_INVALID', '任务步骤格式无效。');
  return input.map((step) => {
    fields(step, ['id', 'label', 'status', 'detail', 'tool', 'siteId']);
    const result = { label: text(step.label, 200), status: step.status };
    assert(['pending', 'planning', 'running', 'executing', 'completed', 'step_completed', 'awaiting_user', 'failed', 'cancelled', 'interrupted'].includes(step.status), 'AGENT_INPUT_INVALID', '任务步骤状态无效。');
    if (step.id !== undefined) result.id = identifier(step.id);
    if (step.detail !== undefined) result.detail = text(step.detail, 1000, 0);
    if (step.tool !== undefined) result.tool = identifier(step.tool);
    if (step.siteId !== undefined) result.siteId = identifier(step.siteId);
    return result;
  });
}

function trace(input, siteBindings) {
  assert(Array.isArray(input) && input.length <= 100, 'AGENT_TRACE_INVALID', '可复用操作超过本机模板范围。');
  const sites = new Set(siteBindings.map((entry) => entry.id));
  return input.map((entry) => {
    fields(entry, ['tool', 'siteId', 'locator', 'value']);
    assert(['open', 'observe', 'click', 'fill', 'select'].includes(entry.tool) && sites.has(entry.siteId), 'AGENT_TRACE_INVALID', '模板仅接受绑定站点的有限只读工具。');
    const result = { tool: entry.tool, siteId: entry.siteId };
    if (['open', 'observe'].includes(entry.tool)) {
      assert(entry.locator === undefined && entry.value === undefined, 'AGENT_TRACE_INVALID', '打开与观察工具不能附带页面数据。');
      return result;
    }
    fields(entry.locator, ['role', 'name', 'readOnly']);
    assert(['button', 'link', 'textbox', 'combobox'].includes(entry.locator.role)
      && entry.locator.readOnly === true, 'AGENT_TRACE_INVALID', '模板动作必须来自已核验的只读控件。');
    const name = text(entry.locator.name, 120).trim();
    assert(name && !SENSITIVE_LOCATOR.test(name), 'AGENT_TRACE_INVALID', '模板不能定位登录、凭据或业务写入控件。');
    if (entry.tool === 'click') {
      assert(['button', 'link'].includes(entry.locator.role) && entry.value === undefined, 'AGENT_TRACE_INVALID', '只读点击格式无效。');
    } else {
      assert((entry.tool === 'fill' && entry.locator.role === 'textbox')
        || (entry.tool === 'select' && entry.locator.role === 'combobox'), 'AGENT_TRACE_INVALID', '只读筛选格式无效。');
      result.value = text(entry.value, 200, 0);
    }
    result.locator = { role: entry.locator.role, name, readOnly: true };
    return result;
  });
}

function parameters(input,recipe){
  assert(Array.isArray(input)&&input.length<=12,'AGENT_PARAMETER_INVALID','最多设置12个查询参数。');
  const names=new Set(),indices=new Set();
  return input.map(entry=>{
    fields(entry,['name','stepIndex','label','defaultValue']);
    assert(typeof entry.name==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(entry.name)&&!['constructor','prototype','__proto__'].includes(entry.name)&&!names.has(entry.name),'AGENT_PARAMETER_INVALID','参数名称须为唯一的小写英文标识。');
    const step=recipe[entry.stepIndex];
    assert(Number.isSafeInteger(entry.stepIndex)&&entry.stepIndex>=0&&step&&['fill','select'].includes(step.tool)&&!indices.has(entry.stepIndex),'AGENT_PARAMETER_INVALID','参数只能绑定成功步骤中的唯一查询或筛选值。');
    const label=text(entry.label,80).trim();assert(label,'AGENT_PARAMETER_INVALID','参数说明不能为空。');
    names.add(entry.name);indices.add(entry.stepIndex);
    return {name:entry.name,stepIndex:entry.stepIndex,label,defaultValue:text(entry.defaultValue??step.value,200,0)};
  });
}
export function resolveSkillParameters(skill,input={}){
  const definitions=parameters(skill.template.parameters??[],skill.template.recipe);
  fields(input,definitions.map(entry=>entry.name));
  return Object.fromEntries(definitions.map(entry=>[entry.name,text(Object.hasOwn(input,entry.name)?input[entry.name]:entry.defaultValue,200,0)]));
}
export function instantiateSkillRecipe(skill,values){
  const resolved=resolveSkillParameters(skill,values),recipe=clone(skill.template.recipe);
  for(const entry of skill.template.parameters??[])recipe[entry.stepIndex].value=resolved[entry.name];
  return trace(recipe,skill.template.siteBindings);
}

function taskView(task) {
  const result = clone(task);
  delete result.sessionId;
  return result;
}
/** Trusted runtime preflight: reject non-replayable inputs before acting on a page. */
export function validateAgentTrace(input, siteBindings) { return trace(input, siteBindings); }
function replayProgress(input,task){
  fields(input,['stepIndex','total','tool','siteId','retries','state','reason']);
  assert(task.skillId&&task.execution!=='demonstration','AGENT_REPLAY_INVALID','重放进度仅属于已保存工作流的运行。');
  assert(Number.isSafeInteger(input.total)&&input.total>=1&&input.total<=100
    &&Number.isSafeInteger(input.stepIndex)&&input.stepIndex>=0&&input.stepIndex<input.total,
  'AGENT_REPLAY_INVALID','重放步骤范围无效。');
  assert(['open','observe','click','fill','select'].includes(input.tool)
    &&task.siteBindings.some(site=>site.id===input.siteId)
    &&Number.isSafeInteger(input.retries)&&input.retries>=0&&input.retries<=1
    &&['executing','recovering','completed','awaiting_user','failed'].includes(input.state),
  'AGENT_REPLAY_INVALID','重放进度格式无效。');
  if(input.reason!==undefined)assert(['STALE_REFERENCE','PAGE_STRUCTURE_CHANGED','LOGIN_REQUIRED'].includes(input.reason),'AGENT_REPLAY_INVALID','重放原因无效。');
  return clone(input);
}
// Provider-reported token usage. Unreported fields stay null; no provider-specific fields are accepted.
function usageRecord(input){
  if(input===null)return null;
  fields(input,['promptTokens','completionTokens','cachedTokens']);
  for(const value of Object.values(input))assert(value===null||Number.isSafeInteger(value)&&value>=0,'AGENT_INPUT_INVALID','用量记录格式无效。');
  return clone(input);
}
// Strict, code-only reflection records. No page text, provider reasoning or free-form model prose.
function reflections(input){  const corrections=new Set(['REOBSERVE_CURRENT_SITE','CORRECT_TOOL_INPUT','NONE']);
  const results=new Set(['pending','verified','needs_review','rejected']);
  const actions=new Set(['reobserve','deliver','await_user_review','stop']);
  assert(Array.isArray(input)&&input.length<=5,'AGENT_INPUT_INVALID','修正记录数量无效。');
  const seen=new Set();
  return input.map(entry=>{
    fields(entry,['id','problemCode','evidenceIds','proposedCorrection','checkResult','nextAction']);
    identifier(entry.id);identifier(entry.problemCode);
    assert(!seen.has(entry.id),'AGENT_INPUT_INVALID','修正记录标识重复。');seen.add(entry.id);
    assert(corrections.has(entry.proposedCorrection)&&results.has(entry.checkResult)&&actions.has(entry.nextAction),'AGENT_INPUT_INVALID','修正记录格式无效。');
    assert(Array.isArray(entry.evidenceIds)&&entry.evidenceIds.length<=30,'AGENT_INPUT_INVALID','修正记录证据引用无效。');
    entry.evidenceIds.forEach(identifier);
    return clone(entry);
  });
}
function attachments(input){
  assert(Array.isArray(input)&&input.length<=6,'AGENT_INPUT_INVALID','附件数量无效。');
  const seen=new Set();
  return input.map(entry=>{
    fields(entry,['id','name','mediaType','kind','size']);
    identifier(entry.id);
    const name=text(entry.name,120);
    assert(/^[^\\/:*?"<>|]{1,120}$/.test(name),'AGENT_INPUT_INVALID','附件名称无效。');
    assert(/^(image|document|text|audio)\//.test(entry.mediaType),'AGENT_INPUT_INVALID','附件类型无效。');
    assert(['image','document','text','audio'].includes(entry.kind),'AGENT_INPUT_INVALID','附件类别无效。');
    assert(Number.isSafeInteger(entry.size)&&entry.size>0&&entry.size<=3*1024*1024,'AGENT_INPUT_INVALID','附件大小无效。');
    assert(!seen.has(name.toLowerCase()),'AGENT_INPUT_INVALID','附件名称重复。');seen.add(name.toLowerCase());
    return {id:entry.id,name,mediaType:entry.mediaType,kind:entry.kind,size:entry.size};
  });
}
const attachmentStoredName=record=>`${record.id}-${record.name.replace(/[\\/:*?"<>|\u0000-\u001F]/g,'_').slice(0,80)}`;
function verification(input){
  fields(input,['status','code','evidenceIds','reviewedAt']);
  assert(['verified','needs_review','user_confirmed'].includes(input.status),'AGENT_VERIFICATION_INVALID','结果验证状态无效。');
  identifier(input.code);assert(Array.isArray(input.evidenceIds)&&input.evidenceIds.length<=30,'AGENT_VERIFICATION_INVALID','结果证据引用无效。');input.evidenceIds.forEach(identifier);
  if(input.reviewedAt!==undefined)text(input.reviewedAt,80);return clone(input);
}
function sourceFingerprint(template){return createHash('sha256').update(JSON.stringify({goalTemplate:template.goalTemplate,siteBindings:template.siteBindings,recipe:template.recipe})).digest('hex');}
function sourceReceipt(input){fields(input,['taskId','fingerprint','completedAt']);identifier(input.taskId);assert(typeof input.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(input.fingerprint));text(input.completedAt,80);return clone(input);}
function validateTask(task) {
  fields(task, ['id', 'kind', 'goal', 'mode', 'execution', 'skillId','skillVersion','parameterValues', 'replay', 'budget','verification','contextSummary','reflections', 'status', 'steps', 'message', 'error', 'awaitingSiteId', 'trace', 'siteBindings', 'projectId', 'attachments', 'usage', 'promptVersion', 'compactions', 'createdAt', 'updatedAt', 'finishedAt', 'sessionId', 'attempt']);
  identifier(task.id);
  assert(task.kind === 'browser' && STATUSES.has(task.status) && MODES.has(task.mode)
    && Number.isSafeInteger(task.attempt) && task.attempt >= 1, 'AGENT_STORE_INVALID', '浏览器任务类型或状态无效。');
  text(task.goal, 2000);
  if(task.execution!==undefined)assert(task.execution==='demonstration'&&task.skillId===undefined,'AGENT_STORE_INVALID','示范任务执行类型无效。');
  const siteBindings = bindings(task.siteBindings, task.mode);
  if(task.projectId!==undefined)identifier(task.projectId);
  steps(task.steps);
  trace(task.trace, siteBindings);
  for (const key of ['createdAt', 'updatedAt', 'sessionId']) text(task[key], 80);
  if (task.finishedAt !== undefined) text(task.finishedAt, 80);
  if (task.skillId !== undefined) identifier(task.skillId);
  if(task.skillVersion!==undefined)assert(task.skillId&&Number.isSafeInteger(task.skillVersion)&&task.skillVersion>=1,'AGENT_STORE_INVALID','工作流运行版本无效。');
  if(task.parameterValues!==undefined){
    assert(task.skillId&&plain(task.parameterValues)&&Object.keys(task.parameterValues).length<=12,'AGENT_STORE_INVALID','工作流运行参数无效。');
    for(const [name,value]of Object.entries(task.parameterValues)){assert(/^[a-z][a-z0-9_]{0,31}$/.test(name)&&!['constructor','prototype','__proto__'].includes(name));text(value,200,0);}
  }
  if(task.replay!==undefined)replayProgress(task.replay,task);
  if(task.budget!==undefined)validateTaskBudget(task.budget);
  if(task.verification!==undefined)verification(task.verification);
  if(task.reflections!==undefined)reflections(task.reflections);
  if(task.attachments!==undefined)task.attachments=attachments(task.attachments);
  if(task.contextSummary!==undefined){fields(task.contextSummary,['requiredSiteIds','hasSelectedMemory']);assert(Array.isArray(task.contextSummary.requiredSiteIds)&&task.contextSummary.requiredSiteIds.length<=3&&task.contextSummary.requiredSiteIds.every(id=>siteBindings.some(site=>site.id===id))&&typeof task.contextSummary.hasSelectedMemory==='boolean');}
  // Provider-reported cost observability: usage may be null when the provider does not report tokens.
  if(task.usage!==undefined)task.usage=usageRecord(task.usage);
  if(task.promptVersion!==undefined)assert(Number.isSafeInteger(task.promptVersion)&&task.promptVersion>=1&&task.promptVersion<=1000,'AGENT_STORE_INVALID','提示词版本无效。');
  if(task.compactions!==undefined)assert(Number.isSafeInteger(task.compactions)&&task.compactions>=0&&task.compactions<=2,'AGENT_STORE_INVALID','压缩次数无效。');
  if (task.message !== undefined) text(task.message, 2000, 0);
  if (task.error !== undefined) {
    fields(task.error, ['code', 'message']);
    identifier(task.error.code);
    text(task.error.message, 1000);
  }
  if (task.awaitingSiteId !== undefined) {
    assert(task.status === 'awaiting_user' && siteBindings.some((site) => site.id === task.awaitingSiteId), 'AGENT_STORE_INVALID', '待接管站点不属于任务。');
  }
}
function validateSkill(skill) {
  fields(skill, ['id', 'kind', 'name', 'pinned', 'version', 'template', 'source', 'createdAt', 'updatedAt']);
  identifier(skill.id);
  assert(skill.kind === 'browser' && Number.isSafeInteger(skill.version)&&skill.version>=1 && typeof skill.pinned === 'boolean', 'AGENT_STORE_INVALID', '浏览器技能格式无效。');
  assert(text(skill.name, 100).trim(), 'AGENT_STORE_INVALID', '技能名称不能为空。');
  fields(skill.template, ['goalTemplate', 'siteBindings', 'recipe','parameters']);
  text(skill.template.goalTemplate, 2000);
  // HTTP is accepted only for literal loopback synthetic templates; execution must revalidate the current site registry.
  const siteBindings = bindings(skill.template.siteBindings, 'mock_browser');
  assert(Array.isArray(skill.template.recipe) && skill.template.recipe.length > 0, 'AGENT_STORE_INVALID', '技能缺少可回放的操作。');
  trace(skill.template.recipe, siteBindings);
  if(skill.template.parameters!==undefined)parameters(skill.template.parameters,skill.template.recipe);
  fields(skill.source, ['taskId']);
  identifier(skill.source.taskId);
  text(skill.createdAt, 80);
  text(skill.updatedAt, 80);
}

async function directory(target) {
  await fs.mkdir(target, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(target);
  assert(stat.isDirectory() && !stat.isSymbolicLink(), 'AGENT_UNSAFE_PATH', '任务存储目录不安全。');
}
async function readJSON(file) {
  try {
    const stat = await fs.lstat(file);
    assert(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 5_000_000, 'AGENT_UNSAFE_PATH', '任务存储文件不安全。');
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    if (error.code === 'AGENT_UNSAFE_PATH') throw error;
    fail('AGENT_STORE_INVALID', '浏览器任务存储无法读取。');
  }
}
async function atomicJSON(file, value) {
  const encoded = `${JSON.stringify(value, null, 2)}\n`;
  assert(Buffer.byteLength(encoded) <= 5_000_000, 'AGENT_STORE_LIMIT', '本机任务存储已达大小上限。');
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await fs.open(temporary, 'wx', 0o600);
    await handle.writeFile(encoded, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fs.rename(temporary, file);
  } finally {
    await handle?.close().catch(() => {});
    await fs.rm(temporary, { force: true }).catch(() => {});
  }
}
function rootFor(dataDir) {
  assert(typeof dataDir === 'string' && path.isAbsolute(dataDir), 'AGENT_UNSAFE_PATH', '任务数据目录必须为仓库外绝对路径。');
  const resolved = path.resolve(dataDir);
  assert(!within(REPOSITORY, resolved), 'AGENT_UNSAFE_PATH', '任务数据必须保存在代码仓库外。');
  const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  if (!ROOTS.has(key)) ROOTS.set(key, { directory: resolved, sessionId: randomUUID(), tail: Promise.resolve(), ready: undefined });
  return ROOTS.get(key);
}
function lockHolderImage(pid) {
  try {
    const listing = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 5000 });
    return listing.stdout?.trim().split(/\r?\n/)[0]?.match(/^"([^"]+)"/)?.[1]?.toLowerCase() ?? '';
  } catch { return ''; }
}

/** 存活校验：pid 存活时在 Windows 上比对映像名，防止退出进程的 PID 被系统进程复用造成永久假锁。 */
async function holderAlive(lock) {
  let alive = true;
  try { process.kill(lock.pid, 0); } catch (error) { if (error.code === 'ESRCH') alive = false; }
  if (!alive) return false;
  if (process.platform !== 'win32') return true;
  const expected = (typeof lock.image === 'string' && lock.image.trim() !== ''
    ? lock.image : path.basename(process.execPath)).toLowerCase();
  const observed = lockHolderImage(lock.pid);
  return observed === '' || observed === expected;
}
async function initialize(root) {
  await directory(root.directory);
  root.directory = await fs.realpath(root.directory);
  assert(!within(REPOSITORY, root.directory), 'AGENT_UNSAFE_PATH', '任务数据必须保存在代码仓库外。');
  const lockPath = path.join(root.directory, '.agent-store.lock');
  const existing = await readJSON(lockPath);
  if (existing) {
    assert(Number.isSafeInteger(existing.pid) && existing.pid > 0, 'AGENT_STORE_LOCKED', '任务存储锁无效。');
    assert(!await holderAlive(existing), 'AGENT_STORE_LOCKED', '任务存储正由其他进程使用。');
    await fs.rm(lockPath);
  }
  try {
    const handle = await fs.open(lockPath, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify({ pid: process.pid, sessionId: root.sessionId, image: path.basename(process.execPath) })); }
    finally { await handle.close(); }
  } catch (error) {
    if (error.code === 'EEXIST') fail('AGENT_STORE_LOCKED', '任务存储正由其他进程使用。');
    throw error;
  }
}

/** Trusted main-process API. Site bindings and trace must be built from verified registry/browser output, never IPC payloads. */
export function createAgentStore({ dataDir, identity: inputIdentity } = {}) {
  const identity = identityView(inputIdentity);
  const root = rootFor(dataDir);
  const operation = (callback) => {
    const result = root.tail.then(async () => {
      root.ready ??= initialize(root);
      await root.ready;
      let current = root.directory;
      for (const part of ['agents', identity.companyId, identity.userId]) { current = path.join(current, part); await directory(current); }
      assert(await fs.realpath(current) === current, 'AGENT_UNSAFE_PATH', '个人任务目录不安全。');
      const file = path.join(current, 'state.json');
      const state = await readJSON(file) ?? { schemaVersion: 1, companyId: identity.companyId, userId: identity.userId, tasks: [], skills: [] };
      try {
        fields(state, ['schemaVersion', 'companyId', 'userId', 'tasks', 'skills','sourceReceipts']);
        assert(state.schemaVersion === 1 && state.companyId === identity.companyId && state.userId === identity.userId
          && Array.isArray(state.tasks) && state.tasks.length <= 1000 && Array.isArray(state.skills) && state.skills.length <= 1000);
        state.tasks.forEach(validateTask);
        state.skills.forEach(validateSkill);
        if(state.sourceReceipts!==undefined){assert(Array.isArray(state.sourceReceipts)&&state.sourceReceipts.length<=1000);state.sourceReceipts.forEach(sourceReceipt);assert(new Set(state.sourceReceipts.map(entry=>entry.taskId)).size===state.sourceReceipts.length);}
        for (const key of ['tasks', 'skills']) assert(new Set(state[key].map((entry) => entry.id)).size === state[key].length);
        for (const skill of state.skills) assert(state.tasks.some((task) => task.id === skill.source.taskId && task.status === 'completed')||(state.sourceReceipts??[]).some(receipt=>receipt.taskId===skill.source.taskId&&receipt.fingerprint===sourceFingerprint(skill.template)), 'AGENT_STORE_INVALID', '技能缺少本人已完成任务来源。');
      } catch (error) {
        if (error.code === 'AGENT_UNSAFE_PATH') throw error;
        fail('AGENT_STORE_INVALID', '浏览器任务存储无法验证。');
      }
      let interrupted = false;
      for (const task of state.tasks) {
        if(task.budget?.lease&&task.sessionId!==root.sessionId){task.budget=finishBudgetLease(task.budget,{leaseId:task.budget.lease.id,abandoned:true});interrupted=true;}
        if ((task.status === 'running'||task.execution==='demonstration'&&task.status==='awaiting_user') && task.sessionId !== root.sessionId) {
          Object.assign(task, { status: 'interrupted', message: task.execution==='demonstration'?'上次示范已中断，请重新开始示范。':'上次浏览器任务被中断，请由用户选择继续。', updatedAt: now() });
          task.finishedAt = task.updatedAt;
          delete task.awaitingSiteId;
          delete task.replay;
          interrupted = true;
        }
        if(task.status==='awaiting_user'&&task.sessionId!==root.sessionId&&task.replay!==undefined){delete task.replay;interrupted=true;}
      }
      if (interrupted) await atomicJSON(file, state);
      return callback(state, () => atomicJSON(file, state));
    });
    root.tail = result.catch(() => {});
    return result;
  };
  const taskById = (state, id) => {
    identifier(id);
    const task = state.tasks.find((entry) => entry.id === id);
    assert(task, 'AGENT_TASK_NOT_FOUND', '当前身份没有此浏览器任务。');
    return task;
  };
  const skillById = (state, id) => {
    identifier(id);
    const skill = state.skills.find((entry) => entry.id === id);
    assert(skill, 'AGENT_SKILL_NOT_FOUND', '当前身份没有此浏览器技能。');
    return skill;
  };
  return Object.freeze({
    listTasks() { return operation((state) => state.tasks.map(taskView).reverse()); },
    listSkills() { return operation((state) => clone(state.skills).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt))); },
    createTask(input) {
      return operation(async (state, save) => {
        fields(input, ['goal', 'siteBindings', 'mode', 'projectId', 'execution', 'skillId','skillVersion','values','budget','contextSummary','attachments']);
        assert(MODES.has(input.mode), 'AGENT_INPUT_INVALID', '浏览器任务运行模式无效。');
        if(input.execution!==undefined)assert(input.execution==='demonstration'&&input.skillId===undefined,'AGENT_INPUT_INVALID','示范任务不能携带工作流引用。');
        const goal = text(input.goal, 2000).trim();
        assert(goal, 'AGENT_INPUT_INVALID', '请说明浏览器任务目标。');
        const siteBindings = bindings(input.siteBindings, input.mode);
        const projectId=input.projectId!==undefined?identifier(input.projectId):undefined;
        if (input.skillId !== undefined) {
          const skill = skillById(state, input.skillId);
          if(input.skillVersion!==undefined)assert(skill.version===input.skillVersion,'AGENT_SKILL_VERSION_CHANGED','工作流已修订，请重新确认参数后运行。');
          assert(JSON.stringify(skill.template.siteBindings) === JSON.stringify(siteBindings), 'AGENT_BINDINGS_CHANGED', '技能绑定的站点来源或版本已变化，请重新确认。');
        }else assert(input.skillVersion===undefined&&input.values===undefined,'AGENT_PARAMETER_INVALID','参数只能用于已保存的工作流。');
        assert(state.tasks.length < 1000, 'AGENT_STORE_LIMIT', '本机浏览器任务数量已达上限。');
        assert(!state.tasks.some((task) => task.status === 'running' || task.status === 'awaiting_user'), 'AGENT_TASK_ACTIVE', '当前身份已有未结束的浏览器任务。');
        const timestamp = now();
        const task = { id: randomUUID(), kind: 'browser', goal, mode: input.mode, siteBindings,
          status: 'running', steps: [], trace: [], attempt: 1, createdAt: timestamp, updatedAt: timestamp, sessionId: root.sessionId };
        if(projectId!==undefined)task.projectId=projectId;
        if(input.execution!==undefined)task.execution=input.execution;
        if(input.budget!==undefined)task.budget=validateTaskBudget(input.budget);
        if(input.contextSummary!==undefined)task.contextSummary=clone(input.contextSummary);
        if(input.attachments!==undefined)task.attachments=attachments(input.attachments);
        if (input.skillId !== undefined){const skill=skillById(state,input.skillId);task.skillId=input.skillId;task.skillVersion=skill.version;task.parameterValues=resolveSkillParameters(skill,input.values);}
        validateTask(task);state.tasks.push(task);
        await save();
        return taskView(task);
      });
    },
    async saveAttachment(id, record, buffer) {
      return operation(async (state) => {
        taskById(state, id);
        const meta = attachments([record])[0];
        const base = path.join(root.directory, 'agents', identity.companyId, identity.userId);
        const dir = path.join(base, 'attachments', id);
        await directory(dir);
        const storedName = attachmentStoredName(meta);
        await fs.writeFile(path.join(dir, storedName), buffer, { mode: 0o600 });
        return { storedName };
      });
    },
    async loadAttachment(id, record) {
      return operation(async (state) => {
        const task = taskById(state, id);
        const meta = (task.attachments ?? []).find(entry => entry.id === record.id && entry.name === record.name);
        assert(meta, 'AGENT_TASK_NOT_FOUND', '任务没有此附件。');
        const base = path.join(root.directory, 'agents', identity.companyId, identity.userId);
        const dir = path.join(base, 'attachments', id);
        await directory(dir);
        const file = path.join(dir, attachmentStoredName(meta));
        const info = await fs.lstat(file);
        assert(info.isFile() && !info.isSymbolicLink() && info.size === meta.size, 'AGENT_UNSAFE_PATH', '附件文件无法验证。');
        return fs.readFile(file);
      });
    },
    updateTask(id, patch) {
      return operation(async (state, save) => {
        fields(patch, ['status', 'steps', 'message', 'error', 'awaitingSiteId', 'trace', 'replay', 'verification', 'reflections', 'usage', 'promptVersion', 'compactions', 'expectedAttempt']);
        const task = taskById(state, id);
        assert(!STOPPED.has(task.status), 'AGENT_TASK_TERMINAL', '已停止任务不能接收迟到结果，请由用户显式继续。');
        if (patch.expectedAttempt !== undefined) assert(patch.expectedAttempt === task.attempt, 'AGENT_TASK_STALE', '此结果来自旧一轮任务。');
        assert(STATUSES.has(patch.status), 'AGENT_INPUT_INVALID', '浏览器任务状态无效。');
        assert(task.status === 'running' || patch.status === 'cancelled', 'AGENT_TASK_RESUME_REQUIRED', '人工接管后必须由用户选择继续。');
        const next = clone(task);
        next.status = patch.status;
        if (patch.steps !== undefined) next.steps = steps(patch.steps);
        if (patch.message !== undefined) next.message = text(patch.message, 2000, 0);
        if (patch.trace !== undefined) next.trace = trace(patch.trace, task.siteBindings);
        if(patch.replay!==undefined)next.replay=replayProgress(patch.replay,task);
        if(patch.verification!==undefined)next.verification=verification(patch.verification);
        if(patch.reflections!==undefined)next.reflections=reflections(patch.reflections);
        if(patch.usage!==undefined)next.usage=usageRecord(patch.usage);
        if(patch.promptVersion!==undefined)next.promptVersion=patch.promptVersion;
        if(patch.compactions!==undefined)next.compactions=patch.compactions;
        if (patch.error !== undefined) {
          assert(['failed', 'cancelled', 'interrupted'].includes(patch.status), 'AGENT_INPUT_INVALID', '仅失败或中断任务可以记录错误。');
          fields(patch.error, ['code', 'message']);
          next.error = { code: identifier(patch.error.code), message: text(patch.error.message, 1000) };
        }
        if (patch.awaitingSiteId !== undefined) {
          assert(patch.status === 'awaiting_user' && task.siteBindings.some((site) => site.id === patch.awaitingSiteId), 'AGENT_INPUT_INVALID', '待接管站点不属于任务。');
          next.awaitingSiteId = patch.awaitingSiteId;
        } else if (patch.status !== 'awaiting_user') delete next.awaitingSiteId;
        next.updatedAt = now();
        if (STOPPED.has(next.status)) next.finishedAt = next.updatedAt;
        validateTask(next);
        Object.assign(task, next);
        // Object.assign does not remove optional fields that were deliberately cleared.
        if (next.awaitingSiteId === undefined) delete task.awaitingSiteId;
        await save();
        return taskView(task);
      });
    },
    claimBudget(id,input){return operation(async(state,save)=>{
      fields(input,['kind','inputBytes','expectedAttempt']);const task=taskById(state,id);
      assert(task.status==='running'&&input.expectedAttempt===task.attempt,'AGENT_TASK_STALE','预算预留来自旧任务。');
      assert(task.budget,'AGENT_BUDGET_LEGACY','旧任务没有可信累计预算，请新建任务。');
      task.budget=claimTaskBudget(task.budget,input);await save();return clone(task.budget);
    });},
    beginBudget(id,{expectedAttempt}){return operation(async(state,save)=>{
      const task=taskById(state,id);assert(task.status==='running'&&task.attempt===expectedAttempt,'AGENT_TASK_STALE','执行时间预留来自旧任务。');
      assert(task.budget,'AGENT_BUDGET_LEGACY','旧任务没有可信累计预算，请新建任务。');task.budget=beginBudgetLease(task.budget);await save();return clone(task.budget);
    });},
    finishBudget(id,{expectedAttempt,leaseId,elapsedMs}){return operation(async(state,save)=>{
      const task=taskById(state,id);assert(task.attempt===expectedAttempt,'AGENT_TASK_STALE','执行时间结算来自旧任务。');
      task.budget=finishBudgetLease(task.budget,{leaseId,elapsedMs});await save();return clone(task.budget);
    });},
    confirmResult(id,input){return operation(async(state,save)=>{
      fields(input,['confirmed','expectedAttempt']);const task=taskById(state,id);
      assert(input.confirmed===true&&input.expectedAttempt===task.attempt,'AGENT_TASK_STALE','请刷新后确认本轮结果。');
      assert(task.status==='awaiting_review'&&task.verification?.status==='needs_review','AGENT_RESULT_NOT_REVIEWABLE','此任务不等待结果核对。');
      task.status='completed';task.updatedAt=now();task.finishedAt=task.updatedAt;task.verification={...task.verification,status:'user_confirmed',code:'USER_CONFIRMED_RESULT',reviewedAt:task.updatedAt};await save();return taskView(task);
    });},
    cleanupTasks(input){return operation(async(state,save)=>{
      fields(input,['before','confirmed']);assert(input.confirmed===true&&typeof input.before==='string'&&Number.isFinite(Date.parse(input.before)),'AGENT_INPUT_INVALID','请确认清理时间范围。');
      const selected=state.tasks.filter(task=>STOPPED.has(task.status)&&task.status!=='awaiting_review'&&Date.parse(task.updatedAt)<Date.parse(input.before));
      for(const task of selected){const sourced=state.skills.filter(skill=>skill.source.taskId===task.id);if(sourced.length){state.sourceReceipts??=[];if(!state.sourceReceipts.some(receipt=>receipt.taskId===task.id))state.sourceReceipts.push({taskId:task.id,fingerprint:sourceFingerprint(sourced[0].template),completedAt:task.finishedAt??task.updatedAt});}}
      state.tasks=state.tasks.filter(task=>!selected.includes(task));const sources=new Set(state.skills.map(skill=>skill.source.taskId));state.sourceReceipts=(state.sourceReceipts??[]).filter(receipt=>sources.has(receipt.taskId));await save();return {deleted:selected.length,sourceReceipts:state.sourceReceipts.length};
    });},
    // Trusted negative transition: a demonstrated completion is not accepted until
    // its final authorization check succeeds. Never exposed as a renderer action.
    invalidateDemonstration(id,patch){
      return operation(async(state,save)=>{
        fields(patch,['status','expectedAttempt','error']);
        const task=taskById(state,id);
        assert(task.execution==='demonstration'&&task.attempt===patch.expectedAttempt,'AGENT_TASK_STALE','示范结果来自旧一轮任务。');
        assert(['cancelled','failed','interrupted'].includes(patch.status),'AGENT_INPUT_INVALID','示范只可作负向终态转换。');
        if(['cancelled','failed','interrupted'].includes(task.status))return taskView(task);
        assert(!state.skills.some(skill=>skill.source.taskId===id),'AGENT_TASK_TERMINAL','已保存为工作流的完成记录不能撤回。');
        const next={...clone(task),status:patch.status,updatedAt:now(),finishedAt:now()};delete next.awaitingSiteId;
        if(patch.error!==undefined){fields(patch.error,['code','message']);next.error={code:identifier(patch.error.code),message:text(patch.error.message,1000)};}
        validateTask(next);state.tasks[state.tasks.indexOf(task)]=next;await save();return taskView(next);
      });
    },
    resumeTask(id,options={}) {
      return operation(async (state, save) => {
        const task = taskById(state, id);
        fields(options,['execution']);
        if(task.execution==='demonstration')assert(options.execution==='demonstration'&&task.sessionId===root.sessionId,'DEMONSTRATION_RESUME_REQUIRED','中断示范必须重新开始，不能交给模型继续。');
        assert(['awaiting_user', 'interrupted', 'failed'].includes(task.status), 'AGENT_TASK_NOT_RESUMABLE', '此任务不能继续。');
        if(task.skillId){const skill=skillById(state,task.skillId);assert((task.skillVersion??1)===skill.version,'AGENT_SKILL_VERSION_CHANGED','工作流已修订，旧运行不能使用新模板继续。');resolveSkillParameters(skill,task.parameterValues);}
        assert(!state.tasks.some((entry) => entry.id !== id && ['running', 'awaiting_user'].includes(entry.status)), 'AGENT_TASK_ACTIVE', '请先结束当前浏览器任务。');
        task.status = 'running';
        task.attempt += 1;
        task.sessionId = root.sessionId;
        task.updatedAt = now();
        delete task.finishedAt;
        delete task.error;
        delete task.awaitingSiteId;
        delete task.message;
        delete task.replay;
        await save();
        return taskView(task);
      });
    },
    saveSkill(input) {
      return operation(async (state, save) => {
        fields(input, ['taskId', 'name', 'pinned']);
        const task = taskById(state, input.taskId);
        assert(task.status === 'completed', 'AGENT_TASK_NOT_COMPLETED', '只有本人已完成的浏览器任务可以保存为技能。');
        assert(!task.verification||['verified','user_confirmed'].includes(task.verification.status),'AGENT_RESULT_UNVERIFIED','请先核对任务结果再保存技能。');
        const name = text(input.name, 100).trim();
        assert(name && (input.pinned === undefined || typeof input.pinned === 'boolean'), 'AGENT_INPUT_INVALID', '技能名称或置顶状态无效。');
        assert(task.trace.length > 0, 'AGENT_TRACE_REQUIRED', '此任务缺少可安全回放的操作，不能保存为技能。');
        assert(state.skills.length < 1000, 'AGENT_STORE_LIMIT', '本机浏览器技能数量已达上限。');
        const timestamp = now();
        const skill = { id: randomUUID(), kind: 'browser', name, pinned: input.pinned ?? false, version: 1,
          template: { goalTemplate: task.goal, siteBindings: clone(task.siteBindings), recipe: trace(task.trace, task.siteBindings) },
          source: { taskId: task.id }, createdAt: timestamp, updatedAt: timestamp };
        validateSkill(skill);
        state.skills.push(skill);
        await save();
        return clone(skill);
      });
    },
    // M-D7: persist an induction-confirmed data recipe. The recipe is revalidated through the
    // same trace whitelist as a demonstrated task; source stays a completed task of this identity.
    saveInducedSkill(input) {
      return operation(async (state, save) => {
        fields(input, ['taskId', 'name', 'recipe', 'pinned', 'description']);
        const task = taskById(state, input.taskId);
        assert(task.status === 'completed', 'AGENT_TASK_NOT_COMPLETED', '归纳来源任务尚未完成。');
        const name = text(input.name, 100).trim();
        assert(name && (input.pinned === undefined || typeof input.pinned === 'boolean'), 'AGENT_INPUT_INVALID', '技能名称或置顶状态无效。');
        const recipe = trace(input.recipe, task.siteBindings);
        assert(recipe.length > 0, 'AGENT_TRACE_REQUIRED', '归纳配方缺少可安全回放的步骤。');
        assert(state.skills.length < 1000, 'AGENT_STORE_LIMIT', '本机浏览器技能数量已达上限。');
        const timestamp = now();
        const skill = { id: randomUUID(), kind: 'browser', name, pinned: input.pinned ?? false, version: 1,
          template: { goalTemplate: input.description ? `${task.goal}\n${text(input.description, 300)}` : task.goal, siteBindings: clone(task.siteBindings), recipe },
          source: { taskId: task.id }, createdAt: timestamp, updatedAt: timestamp };
        validateSkill(skill);
        state.skills.push(skill);
        await save();
        return clone(skill);
      });
    },
    setSkillPinned(id, pinned) {
      return operation(async (state, save) => {
        assert(typeof pinned === 'boolean', 'AGENT_INPUT_INVALID', '置顶状态必须为布尔值。');
        const skill = skillById(state, id);
        skill.pinned = pinned;
        skill.updatedAt = now();
        await save();
        return clone(skill);
      });
    },
    editSkill(input){
      return operation(async(state,save)=>{
        fields(input,['id','name','parameters','expectedVersion']);
        const skill=skillById(state,input.id);
        assert(input.expectedVersion===skill.version,'AGENT_SKILL_VERSION_CHANGED','工作流已修订，请刷新后修改。');
        assert(input.name!==undefined||input.parameters!==undefined,'AGENT_INPUT_INVALID','请填写要修改的内容。');
        const next=clone(skill);
        if(input.name!==undefined){next.name=text(input.name,100).trim();assert(next.name,'AGENT_INPUT_INVALID','技能名称不能为空。');}
        if(input.parameters!==undefined)next.template.parameters=parameters(input.parameters,next.template.recipe);
        next.version++;next.updatedAt=now();validateSkill(next);
        state.skills[state.skills.indexOf(skill)]=next;await save();return clone(next);
      });
    },
    deleteSkill(id) {
      return operation(async (state, save) => {
        const skill = skillById(state, id);
        state.skills.splice(state.skills.indexOf(skill), 1);
        await save();
        return { deleted: true, id };
      });
    },
  });
}
