const bridge = window.pet;
const $ = selector => document.querySelector(selector);
const bubble = $('#bubble');
const bubbleLine = $('#bubble-line');
const bubbleActions = $('#bubble-actions');
const form = $('#task');
const goalInput = $('#task-goal');
const siteBox = $('#task-sites');
const modeInput = $('#task-mode');
const consentTask = $('#consent-task');
const consentPage = $('#consent-page');
const consents = $('#task-consents');
const notice = $('#task-notice');
const submit = $('#task-submit');
const IDLE_HIDE_MS = 6000;
const BUSY_MOODS = new Set(['think', 'work', 'ask']);

let sites = [];
let chosen = new Set();
let spoken = null;
let dismissed = null;
let current = null;
let hideTimer = null;

function button(label, onClick, style) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  if (style) element.className = style;
  element.addEventListener('click', onClick);
  return element;
}

function say(line, actions = [], autoHide = false) {
  clearTimeout(hideTimer);
  hideTimer = null;
  bubbleLine.textContent = line;
  bubbleActions.replaceChildren(...actions);
  bubble.hidden = false;
  if (autoHide) hideTimer = setTimeout(() => { if (!bubble.hidden) bubble.hidden = true; }, IDLE_HIDE_MS);
}

const hideBubble = () => { clearTimeout(hideTimer); hideTimer = null; bubble.hidden = true; };
const closeForm = () => { form.hidden = true; };

async function run(action, payload, doneLine) {
  const result = await bridge.invoke(action, payload);
  if (!result.ok) return { error: result.error?.message || '没有做成，请打开详情面板看看。' };
  closeForm();
  if (doneLine) say(doneLine);
  return {};
}

function renderActions(pet) {
  const actions = [];
  if (pet.review) {
    actions.push(button('核对通过', async () => {
      const { error } = await run('agent.confirmResult', { id: pet.review.taskId, confirmed: true, expectedAttempt: pet.review.attempt });
      if (error) say(error, [button('打开详情', openPanel)]);
    }, 'primary'));
    actions.push(button('有问题', async () => {
      const { error } = await run('agent.confirmResult', { id: pet.review.taskId, confirmed: false, expectedAttempt: pet.review.attempt });
      if (error) say(error, [button('打开详情', openPanel)]);
    }));
  }
  if (pet.actions.includes('cancel') && pet.cancelId) {
    actions.push(button('停下', async () => {
      const { error } = await run('agent.cancel', { id: pet.cancelId }, '好，停下了。');
      if (error) say(error);
    }));
  }
  if (pet.actions.includes('details')) actions.push(button('看详情', openPanel));
  if (pet.mood === 'ask') actions.push(button('稍后', () => { dismissed = pet.signature; hideBubble(); }));
  return actions;
}

const openPanel = () => bridge.invoke('panel.open').then(result => result.ok || say(result.error?.message || '详情面板没有打开。'));

function renderSites() {
  const known = new Set(sites.map(site => site.id));
  chosen = new Set([...chosen].filter(id => known.has(id)));
  siteBox.replaceChildren(...sites.map(site => {
    const label = document.createElement('label');
    label.className = 'check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = site.id;
    box.checked = chosen.has(site.id);
    box.addEventListener('change', () => { if (box.checked) chosen.add(site.id); else chosen.delete(site.id); });
    label.append(box, document.createTextNode(site.label || site.id));
    return label;
  }));
  $('#task-sites-field').hidden = sites.length === 0;
}

function render({ pet, sites: nextSites }) {
  current = pet;
  document.body.dataset.mood = pet.mood;
  if (nextSites) { sites = nextSites; renderSites(); }
  const busy = BUSY_MOODS.has(pet.mood);
  submit.disabled = busy;
  if (pet.signature !== spoken) {
    // 关键节点才开口：签名变了才重新说话，同一件事不反复打扰。
    spoken = pet.signature;
    if (!form.hidden && pet.mood !== 'idle') closeForm();
    if (dismissed === pet.signature) { hideBubble(); return; }
    say(pet.line, renderActions(pet), pet.mood === 'idle');
  } else if (!bubble.hidden) {
    bubbleActions.replaceChildren(...renderActions(pet));
  }
}

function syncConsents() {
  consents.hidden = modeInput.value !== 'compatible_browser';
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  notice.hidden = true;
  const goal = goalInput.value.trim();
  const siteIds = [...chosen].slice(0, 3);
  if (!goal) { notice.textContent = '先告诉我要做什么。'; notice.hidden = false; return; }
  if (!siteIds.length) { notice.textContent = '至少选一个站点。'; notice.hidden = false; return; }
  if (modeInput.value === 'compatible_browser' && !(consentTask.checked && consentPage.checked)) {
    notice.textContent = '需要先勾选两项同意，我才会把内容发给你配置的模型。';
    notice.hidden = false;
    return;
  }
  submit.disabled = true;
  try {
    const { error } = await run('agent.start', { goal, siteIds, mode: modeInput.value, consent: { taskText: true, pageContent: true } }, '收到，这就开始。');
    if (error) { notice.textContent = error; notice.hidden = false; form.hidden = false; submit.disabled = BUSY_MOODS.has(current?.mood); }
  } catch { notice.textContent = '没有送出去，请稍后再试。'; notice.hidden = false; submit.disabled = false; }
});
modeInput.addEventListener('change', syncConsents);
$('#task-cancel').addEventListener('click', closeForm);

$('#creature').addEventListener('click', () => {
  if (!form.hidden) { closeForm(); return; }
  hideBubble();
  notice.hidden = true;
  form.hidden = false;
  submit.disabled = BUSY_MOODS.has(current?.mood);
  goalInput.focus();
});

// 点击穿透：鼠标不在宠物和卡片上时，把点击让给后面的窗口。
let lastHit = null;
document.addEventListener('mousemove', event => {
  const hit = !!document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-hit]');
  if (hit !== lastHit) { lastHit = hit; bridge.hit(hit); }
});
document.addEventListener('mouseleave', () => { lastHit = false; bridge.hit(false); });

syncConsents();
if (!bridge?.invoke || !bridge.onUpdate) {
  say('没有连上本机工作台，请重新打开应用。');
} else {
  bridge.onUpdate(render);
  bridge.hit(true);
  say('正在连接本机工作台…', [], true);
}
