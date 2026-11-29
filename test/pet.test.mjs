import test from 'node:test';
import assert from 'node:assert/strict';
import { reducePet, PET_MOODS } from '../src/pet/reducer.mjs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { petRequest, PET_REQUESTS } from '../src/pet/channel.mjs';
import { createTrustTable } from '../src/core/trusted-windows.mjs';

const panelUrl = pathToFileURL(join(process.cwd(), 'src', 'ui', 'index.html')).href;

test('可信窗口表：只接受已登记窗口的主框架与本机页面', () => {
  const trust = createTrustTable();
  const sender = { mainFrame: { url: panelUrl }, isDestroyed: () => false };
  const event = { sender, senderFrame: sender.mainFrame };
  assert.equal(trust.accepts(event), false, '未登记的窗口一律拒绝');
  const forget = trust.register(sender, panelUrl);
  assert.equal(trust.accepts(event), true);
  assert.equal(trust.accepts({ sender, senderFrame: { url: panelUrl } }), false, '子框架即使地址相同也拒绝');
  assert.equal(trust.accepts({ sender: {}, senderFrame: sender.mainFrame }), false, '别的窗口冒用地址也拒绝');
  assert.equal(trust.accepts({ sender, senderFrame: { url: 'https://example.test/src/ui/index.html' } }), false);
  assert.equal(trust.accepts(null), false);
  assert.equal(trust.accepts({ sender: { ...sender, isDestroyed: () => true }, senderFrame: sender.mainFrame }), false);
  if (process.platform === 'win32') {
    const frame = sender.mainFrame;
    frame.url = panelUrl.replace(/^file:\/\/\/([a-z]):/i, (_match, drive) => `file:///${drive === drive.toLowerCase() ? drive.toUpperCase() : drive.toLowerCase()}:`);
    assert.notEqual(frame.url, panelUrl);
    assert.equal(trust.accepts(event), true, '盘符大小写差异视为同一本机页面');
    frame.url = panelUrl;
  }
  forget();
  assert.equal(trust.accepts(event), false, '窗口关闭后注销');
  assert.equal(trust.size, 0);
});

const task = (patch = {}) => ({ id: 't1', goal: '整理月报', status: 'completed', steps: [], updatedAt: '2026-11-30T00:00:00.000Z', attempt: 1, ...patch });

test('宠物归约：空快照与缺少站点', () => {
  assert.equal(reducePet(undefined).mood, 'idle');
  assert.equal(reducePet(null).line, '有什么要交给我？');
  assert.equal(reducePet({ agentSites: [] }).signature, 'idle:no-sites');
  assert.deepEqual(reducePet({ agentSites: [] }).actions, ['details']);
  assert.equal(reducePet({ agentSites: [{ id: 'a' }] }).actions.length, 0);
});

test('宠物归约：执行中报告当前步骤并可取消', () => {
  const pet = reducePet({ busy: true, agentTasks: [task({ status: 'running', steps: [{ id: 's1', label: '打开站点', status: 'completed' }, { id: 's2', label: '重新观察页面', status: 'executing' }, { id: 's3', label: '读取结果', status: 'pending' }] })] });
  assert.equal(pet.mood, 'work');
  assert.equal(pet.line, '「整理月报」正在做第 2/3 步：重新观察页面');
  assert.deepEqual(pet.actions, ['cancel']);
  assert.equal(pet.cancelId, 't1');
  assert.equal(reducePet({ agentTasks: [task({ status: 'running' })] }).line, '「整理月报」正在准备…');
});

test('宠物归约：等待核对优先于执行与完成，并携带核对凭据', () => {
  const waiting = task({ id: 't2', status: 'awaiting_review', attempt: 3, updatedAt: '2026-11-29T00:00:00.000Z' });
  const running = task({ id: 't1', status: 'running', steps: [{ id: 's1', status: 'running' }] });
  const pet = reducePet({ busy: true, agentTasks: [running, waiting] });
  assert.equal(pet.mood, 'ask');
  assert.equal(pet.signature, 'task:t2:review:3');
  assert.deepEqual(pet.review, { taskId: 't2', attempt: 3 });
  assert.deepEqual(pet.actions, ['review', 'details']);
  assert.equal(Object.isFrozen(pet), true);
  assert.deepEqual(Object.keys(pet).sort(), ['actions', 'line', 'mood', 'review', 'signature']);
});

test('宠物归约：启动规划高于旧的完成；终态取最新', () => {
  assert.equal(reducePet({ busy: true, agentTasks: [task()] }).mood, 'think');
  const pets = reducePet({ agentTasks: [task({ id: 'old', updatedAt: '2026-11-28T00:00:00.000Z' }), task({ id: 'new', status: 'failed', error: { message: '页面结构变了' }, updatedAt: '2026-11-30T00:00:00.000Z' })] });
  assert.equal(pets.mood, 'oops');
  assert.equal(pets.line, '「整理月报」没走通：页面结构变了');
  assert.equal(reducePet({ agentTasks: [task({ status: 'cancelled' })] }).signature, 'task:t1:cancelled');
  assert.equal(reducePet({ agentTasks: [task()] }).mood, 'done');
});

test('宠物归约：传统月报运行与示范录制', () => {
  const run = reducePet({ busy: true, runs: [{ id: 'r1', month: '2026-10', status: 'running', updatedAt: '2026-11-30T00:00:00.000Z' }] });
  assert.equal(run.mood, 'work');
  assert.equal(run.line, '正在整理 2026-10 月报…');
  assert.equal(run.cancelId, undefined);
  assert.equal(reducePet({ demonstration: { taskId: 'd1', status: 'awaiting_user' } }).mood, 'ask');
  const recording = reducePet({ demonstration: { taskId: 'd1', status: 'recording' } });
  assert.equal(recording.mood, 'work');
  assert.equal(recording.cancelId, 'd1');
  assert.equal(reducePet({ demonstration: null }).mood, 'idle');
});

test('宠物归约：恶意或畸形输入不抛错，台词长度受限', () => {
  const weird = { agentTasks: [null, 'x', 5, { status: 'running', steps: 'nope' }, { status: 'awaiting_review', id: { evil: true }, attempt: 'a' }], runs: 'x', demonstration: 7, busy: 'yes' };
  assert.ok(PET_MOODS.includes(reducePet(weird).mood));
  const long = reducePet({ agentTasks: [task({ status: 'failed', error: { message: '错'.repeat(300) } })] });
  assert.ok(long.line.length < 120);
  assert.ok(long.line.endsWith('…'));
});

test('宠物通道：只放行白名单动作，多余字段丢弃', () => {
  assert.deepEqual(PET_REQUESTS, ['agent.start', 'agent.cancel', 'agent.resume', 'agent.confirmResult', 'panel.open']);
  for (const bad of ['site.register', 'credential.save', 'model.profile.save', 'workflow.delete', 'agent.start '.trim() + 'x', '', undefined, 7, '__proto__']) {
    assert.throws(() => petRequest(bad, {}), error => error.code === 'PET_ACTION_DENIED');
  }
  assert.throws(() => petRequest('constructor', {}), error => error.code === 'PET_ACTION_DENIED');
  const request = petRequest('agent.start', { goal: '整理月报', siteIds: ['a'], mode: 'compatible_browser', consent: { taskText: true, pageContent: true }, budgetOptions: { steps: 999 }, attachments: [], enableReflection: true });
  assert.deepEqual(request, { action: 'agent.start', payload: { goal: '整理月报', siteIds: ['a'], mode: 'compatible_browser', consent: { taskText: true, pageContent: true } } });
  assert.deepEqual(petRequest('agent.cancel', { id: 't1', extra: 1 }), { action: 'agent.cancel', payload: { id: 't1' } });
  assert.deepEqual(petRequest('panel.open', { anything: true }), { action: 'panel.open', payload: {} });
});

test('宠物通道：同意项必须显式给出，开始任务要求合法站点与方式', () => {
  const base = { goal: '整理月报', siteIds: ['a'], mode: 'compatible_browser' };
  assert.throws(() => petRequest('agent.start', base), error => error.code === 'PAGE_CONTENT_CONSENT_REQUIRED');
  assert.throws(() => petRequest('agent.start', { ...base, consent: { taskText: true } }), error => error.code === 'PAGE_CONTENT_CONSENT_REQUIRED');
  assert.throws(() => petRequest('agent.start', { ...base, consent: { taskText: 'true', pageContent: 1 } }), error => error.code === 'PAGE_CONTENT_CONSENT_REQUIRED');
  for (const bad of [{ ...base, goal: '  ' }, { ...base, siteIds: [] }, { ...base, siteIds: ['a', 'b', 'c', 'd'] }, { ...base, siteIds: 'a' }, { ...base, mode: 'model' }, { ...base, mode: 'compatible_browser ' }]) {
    assert.throws(() => petRequest('agent.start', { ...bad, consent: { taskText: true, pageContent: true } }), error => error.code === 'AGENT_CONFIG_INVALID');
  }
  assert.deepEqual(petRequest('agent.start', { goal: '整理月报', siteIds: ['a'], mode: 'mock_browser' }).payload.consent, { taskText: true, pageContent: true });
  assert.throws(() => petRequest('agent.resume', { id: 't1' }), error => error.code === 'PAGE_CONTENT_CONSENT_REQUIRED');
  assert.deepEqual(petRequest('agent.resume', { id: 't1', consent: { taskText: true, pageContent: true } }).payload, { id: 't1', consent: { taskText: true, pageContent: true } });
  assert.deepEqual(petRequest('agent.confirmResult', { id: 't1', confirmed: false, expectedAttempt: 2 }).payload, { id: 't1', confirmed: false, expectedAttempt: 2 });
  assert.throws(() => petRequest('agent.start', 'not-an-object'), error => error.code === 'AGENT_CONFIG_INVALID');
});
