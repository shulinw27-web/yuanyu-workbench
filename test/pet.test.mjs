import test from 'node:test';
import assert from 'node:assert/strict';
import { reducePet, PET_MOODS } from '../src/pet/reducer.mjs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { petRequest, PET_REQUESTS } from '../src/pet/channel.mjs';
import { createTrustTable } from '../src/core/trusted-windows.mjs';
import { coversDisplay, isDisplayCovered, clampToWorkArea, shouldShow, createPresenceWatch } from '../src/pet/presence.mjs';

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

const screenBounds = { x: 0, y: 0, width: 1920, height: 1080 };

test('在场判定：只有盖满整块屏幕才算全屏', () => {
  assert.equal(coversDisplay({ x: 0, y: 0, width: 1920, height: 1080 }, screenBounds), true);
  assert.equal(coversDisplay({ x: -8, y: -8, width: 1936, height: 1096 }, screenBounds), true, '无边框全屏常比屏幕略大');
  assert.equal(coversDisplay({ x: 0, y: 0, width: 1920, height: 1032 }, screenBounds), false, '最大化窗口留着任务栏，不算全屏');
  assert.equal(coversDisplay({ x: 200, y: 100, width: 1920, height: 1080 }, screenBounds), false, '偏移出去不算');
  assert.equal(coversDisplay({ x: 0, y: 0, width: 0, height: 1080 }, screenBounds), false);
  for (const bad of [null, undefined, 'x', 7, {}, { x: Number.NaN, y: 0, width: 1, height: 1 }]) assert.equal(coversDisplay(bad, screenBounds), false);
  assert.equal(coversDisplay(screenBounds, null), false);
  assert.equal(isDisplayCovered([{ x: 0, y: 0, width: 100, height: 100 }, { x: 0, y: 0, width: 1920, height: 1080 }], screenBounds), true);
  assert.equal(isDisplayCovered([{ x: 0, y: 0, width: 100, height: 100 }], screenBounds), false);
  assert.equal(isDisplayCovered(null, screenBounds), false);
  assert.equal(isDisplayCovered('nope', screenBounds), false);
});

test('在场判定：窗口越界时拉回工作区，尺寸尽量不动', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1032 };
  assert.deepEqual(clampToWorkArea({ x: 100, y: 100, width: 340, height: 420 }, area), { x: 100, y: 100, width: 340, height: 420 }, '本来就在里面不动');
  assert.deepEqual(clampToWorkArea({ x: 5000, y: 5000, width: 340, height: 420 }, area), { x: 1580, y: 612, width: 340, height: 420 });
  assert.deepEqual(clampToWorkArea({ x: -900, y: -400, width: 340, height: 420 }, area), { x: 0, y: 0, width: 340, height: 420 });
  assert.deepEqual(clampToWorkArea({ x: 10, y: 10, width: 4000, height: 4000 }, area), { x: 0, y: 0, width: 1920, height: 1032 }, '比工作区还大就缩到工作区');
  const box = { x: 1, y: 2, width: 3, height: 4 };
  assert.equal(clampToWorkArea(box, null), box);
  assert.equal(clampToWorkArea(box, 'nope'), box);
});

test('在场判定：用户手动隐藏优先于自动隐藏', () => {
  assert.equal(shouldShow(), true);
  assert.equal(shouldShow({}), true);
  assert.equal(shouldShow({ userHidden: true }), false);
  assert.equal(shouldShow({ autoHidden: true }), false);
  assert.equal(shouldShow({ userHidden: true, autoHidden: true }), false);
});

test('在场判定：连续命中才隐藏，落空即恢复，探测不可用一律不隐藏', async () => {
  const changes = [];
  let covered = false;
  const watch = createPresenceWatch({ probe: async () => (covered ? [screenBounds] : []), getBounds: () => screenBounds, confirmations: 2, onChange: value => changes.push(value) });
  assert.equal(await watch.sample(), false, '没全屏时保持显示');
  covered = true;
  assert.equal(await watch.sample(), false, '第一次命中不隐藏');
  assert.equal(await watch.sample(), true, '第二次命中才隐藏');
  assert.equal(await watch.sample(), true, '持续命中保持隐藏');
  covered = false;
  assert.equal(await watch.sample(), false, '一次落空立即恢复');
  assert.deepEqual(changes, [true, false], '状态没变不重复通知');
  assert.deepEqual(watch.state(), { autoHidden: false, hits: 0 });

  const single = createPresenceWatch({ probe: async () => [screenBounds], getBounds: () => screenBounds, confirmations: 1 });
  assert.equal(await single.sample(), true, 'confirmations=1 时首次命中即隐藏');

  const broken = createPresenceWatch({ probe: async () => { throw new Error('探测不可用'); }, getBounds: () => screenBounds, confirmations: 1, onChange: value => changes.push(value) });
  assert.equal(await broken.sample(), false, '探测抛错按没全屏处理');
  const garbage = createPresenceWatch({ probe: async () => 'nope', getBounds: () => screenBounds, confirmations: 1 });
  assert.equal(await garbage.sample(), false, '探测返回非数组按没全屏处理');
  const noBounds = createPresenceWatch({ probe: async () => [screenBounds], getBounds: () => { throw new Error('拿不到屏幕'); }, confirmations: 1 });
  assert.equal(await noBounds.sample(), false, '拿不到屏幕范围时也不隐藏');
  const missing = createPresenceWatch({ probe: null, getBounds: () => screenBounds, confirmations: 1 });
  assert.equal(await missing.sample(), false, '没有探测能力时不做任何事');
  missing.start();
  missing.stop();
  assert.deepEqual(changes, [true, false], '异常路径不得触发通知');
});
