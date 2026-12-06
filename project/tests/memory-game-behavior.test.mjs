import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let importCounter = 0;

class ClassList {
  constructor() { this.values = new Set(); }
  add(...values) { values.forEach(value => this.values.add(value)); }
  remove(...values) { values.forEach(value => this.values.delete(value)); }
  contains(value) { return this.values.has(value); }
}

class FakeElement {
  constructor(env, tagName = 'div', id = '') {
    this.env = env;
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.style = { display: '' };
    this.listeners = new Map();
    this.dataset = {};
    this.classList = new ClassList();
    this.value = '';
    this.checked = false;
    this.files = [];
    this.textContent = '';
    this._innerHTML = '';
    this._id = '';
    this.accept = '';
    env.elements.push(this);
    if (id) this.id = id;
  }

  set id(value) { this._id = value; }
  get id() { return this._id; }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    this.children = this.children.filter(item => item !== child);
    child.parentElement = null;
  }

  addEventListener(type, callback) {
    const callbacks = this.listeners.get(type) ?? [];
    callbacks.push(callback);
    this.listeners.set(type, callbacks);
  }

  dispatch(type, extra = {}) {
    for (const callback of this.listeners.get(type) ?? []) {
      callback({ target: this, currentTarget: this, ...extra });
    }
  }

  click() { this.dispatch('click'); }

  querySelectorAll(selector) {
    const tags = selector.split(',').map(value => value.trim().toUpperCase());
    const result = [];
    const visit = element => {
      for (const child of element.children) {
        if (tags.includes(child.tagName)) result.push(child);
        visit(child);
      }
    };
    visit(this);
    return result;
  }

  set innerHTML(value) {
    this._innerHTML = value;
    if (value === '') {
      this.children = [];
      return;
    }

    if (this.id === 'settings-panel' && value.includes('set-revert-delay')) {
      const controls = [
        ['input', 'set-show-ruby', '', false],
        ['input', 'set-revert-delay', '1000', false],
        ['select', 'set-pair-remove', 'grey', false],
        ['input', 'set-font-size', '18', false],
        ['input', 'set-always-show-time', '', false],
        ['input', 'set-countdown-seconds', '60', false],
      ];
      for (const [tag, id, controlValue, checked] of controls) {
        if (!value.includes(id) || this.env.document.getElementById(id)) continue;
        const element = new FakeElement(this.env, tag, id);
        element.value = controlValue;
        element.checked = checked;
        this.appendChild(element);
      }
    }
  }

  get innerHTML() { return this._innerHTML; }
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function boot({ defaultPairText = 'D,9\nE,8\n', deferDefaultFetch = false, denyStorageRead = false } = {}) {
  const env = {
    elements: [],
    documentListeners: new Map(),
    alerts: [],
    timeoutQueue: new Map(),
    nextTimeout: 1,
    intervals: new Set(),
    nextInterval: 1,
    deferredFetch: deferDefaultFetch ? createDeferred() : null,
  };

  const body = new FakeElement(env, 'body');
  env.document = {
    body,
    createElement: tag => new FakeElement(env, tag),
    getElementById: id => env.elements.find(element => element.id === id) ?? null,
    addEventListener(type, callback) {
      const callbacks = env.documentListeners.get(type) ?? [];
      callbacks.push(callback);
      env.documentListeners.set(type, callbacks);
    },
  };

  const add = (tag, id, parent = body) => {
    const element = new FakeElement(env, tag, id);
    parent.appendChild(element);
    return element;
  };

  const controls = add('div', 'controls');
  add('div', 'game-board');
  const fileInput = add('input', 'file-input');
  fileInput.style.display = 'none';
  fileInput.accept = '.txt';
  add('input', 'use-file');
  const pairCount = add('select', 'pair-count');
  pairCount.value = 'max';
  const mode = add('select', 'mode');
  mode.value = 'random';
  const showRuby = add('input', 'show-ruby');
  showRuby.checked = true;
  const enableTimer = add('input', 'enable-timer');
  enableTimer.checked = true;
  add('button', 'start-game');
  add('div', 'log-area');
  add('div', 'settings-panel');

  const storage = new Map();
  env.storage = storage;
  globalThis.document = env.document;
  globalThis.window = {
    innerWidth: 1200,
    addEventListener() {},
  };
  globalThis.localStorage = {
    removeItem: key => storage.delete(key),
    getItem: key => {
      if (denyStorageRead) throw new Error('PRIVATE_STORAGE_READ_SENTINEL');
      return storage.get(key) ?? null;
    },
    setItem: (key, value) => storage.set(key, value),
  };
  globalThis.alert = message => env.alerts.push(message);
  globalThis.setTimeout = callback => {
    const id = env.nextTimeout++;
    env.timeoutQueue.set(id, callback);
    return id;
  };
  globalThis.clearTimeout = id => env.timeoutQueue.delete(id);
  globalThis.setInterval = callback => {
    const id = env.nextInterval++;
    env.intervals.add(id);
    return id;
  };
  globalThis.clearInterval = id => env.intervals.delete(id);
  globalThis.FileReader = class {
    readAsText(file) {
      this.result = file.content;
      this.onload?.({ target: { result: this.result } });
    }
  };
  globalThis.fetch = async () => {
    if (env.deferredFetch) return env.deferredFetch.promise;
    return { ok: true, text: async () => defaultPairText };
  };

  const moduleUrl = pathToFileURL(path.join(ROOT, 'main.js')).href + `?audit=${++importCounter}`;
  await import(moduleUrl);
  for (const callback of env.documentListeners.get('DOMContentLoaded') ?? []) callback();
  env.settle = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };
  await env.settle();

  env.controls = controls;
  env.fileInput = fileInput;
  env.pairCount = pairCount;
  env.mode = mode;
  env.showRuby = showRuby;
  env.enableTimer = enableTimer;
  env.useFile = env.document.getElementById('use-file');
  env.startButton = env.document.getElementById('start-game');
  env.board = env.document.getElementById('game-board');
  env.timerDisplay = env.document.getElementById('timer-display');
  env.runTimeouts = () => {
    const errors = [];
    const pending = [...env.timeoutQueue.entries()];
    env.timeoutQueue.clear();
    for (const [, callback] of pending) {
      try { callback(); } catch (error) { errors.push(error); }
    }
    return errors;
  };
  env.importPairs = text => {
    env.fileInput.files = [{ content: text }];
    env.fileInput.value = 'selected-file.txt';
    env.fileInput.dispatch('change');
  };
  env.start = pairCountValue => {
    env.pairCount.value = String(pairCountValue);
    env.startButton.click();
  };
  return env;
}

function settingsButton(env) {
  return env.elements.find(element => element.tagName === 'BUTTON' && element.textContent === '⚙️ 設定');
}

function cardTexts(env) {
  return env.board.children.map(card => card.children[0]).filter(Boolean);
}

test('settings button exposes one authoritative settings panel', async () => {
  const env = await boot();
  assert.equal(env.elements.filter(element => element.id === 'settings-panel').length, 1);
  const button = settingsButton(env);
  assert.ok(button, 'settings button should exist');
  button.click();
  const panel = env.document.getElementById('settings-panel');
  assert.notEqual(panel.style.display, 'none');
  assert.ok(env.document.getElementById('load-settings-file'));
  assert.ok(env.document.getElementById('export-settings'));
});

test('visible Ruby and timer controls govern the next game', async () => {
  const env = await boot({ defaultPairText: '｜漢字《かんじ》,meaning\n' });
  await env.settle();
  env.start(1);
  assert.ok(cardTexts(env).some(element => element.innerHTML.includes('<ruby>')), 'checked Show Ruby should render ruby');

  env.showRuby.checked = false;
  env.enableTimer.checked = false;
  env.start(1);
  assert.ok(cardTexts(env).every(element => !element.innerHTML.includes('<ruby>')), 'unchecked Show Ruby should suppress ruby markup');
  assert.equal(env.timerDisplay.textContent, '', 'unchecked timer must not show/start a timer');
  assert.equal(env.intervals.size, 0, 'unchecked timer must clear active interval');
});

test('hide mode removes a matched pair without delayed null-state failure', async () => {
  const env = await boot({ defaultPairText: 'A,1\n' });
  await env.settle();
  const removeMode = env.document.getElementById('set-pair-remove');
  removeMode.value = 'hide';
  env.start(1);
  const [first, second] = env.board.children;
  first.click();
  second.click();
  const errors = env.runTimeouts();
  assert.deepEqual(errors, []);
  assert.ok(first.classList.contains('removed'));
  assert.ok(second.classList.contains('removed'));
});

test('late default pair fetch cannot overwrite external-file mode', async () => {
  const env = await boot({ deferDefaultFetch: true });
  env.useFile.checked = true;
  env.useFile.dispatch('change');
  env.importPairs('EXTERNAL,1\nSECOND,2\n');
  env.deferredFetch.resolve({ ok: true, text: async () => 'DEFAULT,9\n' });
  await env.settle();
  env.start(2);
  const values = env.board.children.map(card => card.dataset.value);
  assert.ok(values.includes('EXTERNAL'));
  assert.ok(values.includes('SECOND'));
  assert.ok(!values.includes('DEFAULT'));
});

test('re-entering external-file mode does not retain a stale file selection with cleared state', async () => {
  const env = await boot();
  env.useFile.checked = true;
  env.useFile.dispatch('change');
  env.importPairs('A,1\n');
  env.useFile.checked = false;
  env.useFile.dispatch('change');
  env.useFile.checked = true;
  env.useFile.dispatch('change');
  assert.equal(env.fileInput.value, '');
});

test('re-activating the selected first card is a no-op and preserves normal match/mismatch behavior', async () => {
  const env = await boot({ defaultPairText: 'A,1\nB,2\n' });
  await env.settle();
  env.mode.value = 'ascending';

  env.start(1);
  const [first, second] = env.board.children;
  assert.equal(first.tagName, 'BUTTON');
  first.click();
  first.click();

  assert.ok(first.classList.contains('flipped'));
  assert.equal(env.timeoutQueue.size, 0, 'same-card reactivation must not schedule mismatch rollback');

  second.click();
  assert.ok(first.classList.contains('matched'));
  assert.ok(second.classList.contains('matched'));
  assert.equal(env.timeoutQueue.size, 0, 'normal matching pair must remain immediate');

  env.start(2);
  const mismatchFirst = env.board.children[0];
  const mismatchSecond = env.board.children.find(
    card => card !== mismatchFirst && card.dataset.pairId !== mismatchFirst.dataset.pairId
  );
  assert.ok(mismatchSecond, 'fixture must expose a distinct nonmatching card');
  mismatchFirst.click();
  mismatchSecond.click();
  assert.equal(env.timeoutQueue.size, 1, 'distinct nonmatching cards must retain rollback timing');

  const errors = env.runTimeouts();
  assert.deepEqual(errors, []);
  assert.ok(!mismatchFirst.classList.contains('flipped'));
  assert.ok(!mismatchSecond.classList.contains('flipped'));
});

test('starting a new round clears transient first-card state', async () => {
  const env = await boot({ defaultPairText: 'A,1\nB,2\n' });
  await env.settle();
  env.mode.value = 'ascending';
  env.start(1);
  env.board.children[0].click();
  env.start(1);
  const newFirst = env.board.children[0];
  newFirst.click();
  assert.ok(newFirst.classList.contains('flipped'));
  assert.ok(!newFirst.classList.contains('matched'));
});

test('distinct source rows get distinct pair identities', async () => {
  const env = await boot();
  env.useFile.checked = true;
  env.useFile.dispatch('change');
  env.importPairs('ab,c\na,bc\n');
  env.start(2);
  const ids = new Set(env.board.children.map(card => card.dataset.pairId));
  assert.equal(ids.size, 2);
});

test('pair file picker advertises both txt and csv inputs', async () => {
  const html = await fs.readFile(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /id="file-input"[^>]*accept="[^"]*\.txt[^"]*\.csv[^"]*"/);
});

test('csv import preserves quoted commas, escaped quotes, and CRLF records', async () => {
  const env = await boot();
  env.useFile.checked = true;
  env.useFile.dispatch('change');
  env.importPairs('"New York, NY",都市\r\n"He said ""hi""",挨拶\r\n');
  env.start(2);
  const values = env.board.children.map(card => card.dataset.value);
  assert.ok(values.includes('New York, NY'));
  assert.ok(values.includes('He said "hi"'));
  assert.ok(values.includes('都市'));
  assert.ok(values.includes('挨拶'));
});

test('malformed csv import reports row number and preserves the last valid pair set', async () => {
  const env = await boot();
  env.useFile.checked = true;
  env.useFile.dispatch('change');
  env.importPairs('KEEP,1\n');
  env.importPairs('A,B,C\n');
  assert.match(env.alerts.at(-1) ?? '', /1/);
  assert.equal(env.startButton.disabled, false);
  env.start(1);
  const values = env.board.children.map(card => card.dataset.value);
  assert.ok(values.includes('KEEP'));
  assert.ok(values.includes('1'));
  assert.ok(!values.includes('A'));
});

test('missing csv column fails closed instead of replacing valid imported pairs', async () => {
  const env = await boot();
  env.useFile.checked = true;
  env.useFile.dispatch('change');
  env.importPairs('KEEP,1\n');
  env.importPairs('ONLY_ONE_COLUMN\n');
  assert.match(env.alerts.at(-1) ?? '', /1/);
  env.start(1);
  const values = env.board.children.map(card => card.dataset.value);
  assert.ok(values.includes('KEEP'));
  assert.ok(!values.includes('ONLY_ONE_COLUMN'));
});

test('quoted empty single-column record rejects the whole candidate but blank lines remain allowed', async () => {
  const env = await boot();
  env.useFile.checked = true;
  env.useFile.dispatch('change');
  env.importPairs('KEEP,1\n');
  env.importPairs('REPLACE,2\n""\n');
  assert.match(env.alerts.at(-1) ?? '', /2行目/);
  assert.equal(env.startButton.disabled, false);
  env.start(1);
  const preserved = env.board.children.map(card => card.dataset.value);
  assert.ok(preserved.includes('KEEP'));
  assert.ok(!preserved.includes('REPLACE'));
  const alertCount = env.alerts.length;
  env.importPairs('\n  \n"",ACCEPTED\n');
  assert.equal(env.alerts.length, alertCount);
  env.start(1);
  const accepted = env.board.children.map(card => card.dataset.value);
  assert.ok(accepted.includes(''));
  assert.ok(accepted.includes('ACCEPTED'));
});

test('private imported pair values and INI values never enter developer debug logs',async()=>{
  const pairSecret='PRIVATE_PAIR_SENTINEL_481920';
  const iniSecret='PRIVATE_INI_SENTINEL_579134';
  const emitted=[];
  const previousLog=console.log,previousWarn=console.warn;
  console.log=(...values)=>emitted.push(values);
  console.warn=(...values)=>emitted.push(values);
  try{
    const env=await boot({defaultPairText:pairSecret+',default\n'});
    await env.settle();
    env.useFile.checked=true;
    env.useFile.dispatch('change');
    env.importPairs(pairSecret+',external\n');
    await env.settle();
    env.start(1);
    const {loadSettingsFromIni}=await import('../../settings-panel.js');
    loadSettingsFromIni('pairRemoveMode = '+iniSecret+'\n');
    assert.ok(emitted.length>0,'exercise the actual DEBUG console paths');
    const serialized=JSON.stringify(emitted);
    assert.ok(!serialized.includes(pairSecret),'imported/default pair content leaked to console');
    assert.ok(!serialized.includes(iniSecret),'imported INI content leaked to console');
    assert.match(serialized,/pairCount/,'import logs should retain safe counts');
    assert.match(serialized,/keyCount/,'INI logs should retain safe counts');
  }finally{
    console.log=previousLog;
    console.warn=previousWarn;
  }
});

test('settings save, autosave, start and failed reload do not expose imported or malformed content', async () => {
  const iniSecret = 'PRIVATE_INI_AFTER_IMPORT_271828';
  const brokenSecret = 'PRIVATE_SAVED_JSON_ERROR_314159';
  const emitted = [];
  const previousLog = console.log;
  const previousWarn = console.warn;
  console.log = (...values) => emitted.push(values);
  console.warn = (...values) => emitted.push(values);
  try {
    const env = await boot({ defaultPairText: 'A,1\n' });
    const { loadSettings, loadSettingsFromIni } = await import('../../settings-panel.js');
    loadSettingsFromIni('pairRemoveMode = ' + iniSecret + '\n');
    const saveButton = env.document.getElementById('save-settings');
    assert.ok(saveButton, 'setup must register a real save-button action');
    saveButton.click();
    env.document.getElementById('set-font-size').dispatch('change');
    loadSettings();
    env.start(1);

    localStorage.setItem('memorySettings', '{"pairRemoveMode":"' + brokenSecret + '",invalid');
    assert.doesNotThrow(() => loadSettings(), 'invalid stored JSON must be handled');
    const serialized = JSON.stringify(emitted);
    assert.ok(!serialized.includes(iniSecret), 'saved/changed/started settings leaked');
    assert.ok(!serialized.includes(brokenSecret), 'invalid JSON exception text leaked');
    assert.match(serialized, /設定を保存しました/, 'save event should actually run');
    assert.match(serialized, /設定変更を検知して保存/, 'autosave event should actually run');
    assert.match(serialized, /ゲーム開始ボタン押下/, 'start log should actually run');
    assert.match(serialized, /設定の読み込みに失敗しました/, 'failed-reload warning should remain visible');
    assert.match(serialized, /keyCount/, 'safe INI diagnostics should remain');
  } finally {
    console.log = previousLog;
    console.warn = previousWarn;
  }
});

test('default pair fetch failure warns safely and retains fallback behavior', async () => {
  const fetchErrorSecret = 'PRIVATE_FETCH_EXCEPTION_161803';
  const emitted = [];
  const previousWarn = console.warn;
  console.warn = (...args) => emitted.push(args);
  try {
    const env = await boot({ deferDefaultFetch: true });
    env.deferredFetch.reject(new Error(fetchErrorSecret));
    await env.settle();
    assert.ok(emitted.some(args => args[0]?.includes('フォールバックに切り替え')), 'fallback warning must occur');
    assert.ok(!JSON.stringify(emitted).includes(fetchErrorSecret), 'fetch exception payload leaked');
    assert.equal(env.startButton.disabled, false, 'fallback data should remain playable');
    env.start(1);
    assert.equal(env.board.children.length, 2, 'fallback should still generate one pair');
  } finally {
    console.warn = previousWarn;
  }
});

test('uniform shuffle samples without biasing sort and preserves source/ascending semantics', async () => {
  const env = await boot({ defaultPairText: 'A,1\nB,2\nC,3\n' });
  await env.settle();
  const previousRandom = Math.random;
  Math.random = () => 0;
  try {
    env.mode.value = 'random';
    env.start(2);
    const randomCards = env.board.children;
    assert.deepEqual(randomCards.map(card => card.dataset.value), ['3', 'A', '1', 'C']);
    assert.deepEqual(randomCards.map(card => card.dataset.pairId), ['pair-0', 'pair-1', 'pair-1', 'pair-0']);
    env.mode.value = 'ascending';
    env.start(2);
    assert.deepEqual(env.board.children.map(card => card.dataset.value), ['1', 'B', '2', 'A'],
      'ascending must still select the original first two source pairs');
    env.start(1);
    assert.deepEqual(env.board.children.map(card => card.dataset.value), ['1', 'A'],
      'single-pair board must remain playable and shuffled');
  } finally {
    Math.random = previousRandom;
  }
});

test('partial random sampling chooses every ordered pair of distinct source rows', async () => {
  const env = await boot({ defaultPairText: 'A,1\nB,2\nC,3\n' });
  await env.settle();
  const previousRandom = Math.random;
  const samples = new Set();
  try {
    env.mode.value = 'random';
    for (let first = 0; first < 3; first++) {
      for (let second = 0; second < 2; second++) {
        let calls = 0;
        Math.random = () => [first / 3, second / 2][calls++] ?? 0;
        env.start(2);
        assert.equal(calls, 5, 'two sample choices plus three card swaps');
        const selected = [0, 1].map(id => env.board.children
          .filter(card => card.dataset.pairId === 'pair-' + id)
          .map(card => card.dataset.value).sort().join(','));
        samples.add(selected.join('|'));
      }
    }
    assert.equal(samples.size, 6);
    assert.deepEqual([...samples].sort(), ['1,A|2,B', '1,A|3,C', '2,B|1,A', '2,B|3,C', '3,C|1,A', '3,C|2,B']);
  } finally {
    Math.random = previousRandom;
  }
});

test('small selection avoids shuffling unselected rows and MAX still shuffles all', async () => {
  const env = await boot({ defaultPairText: Array.from({length: 1000}, (_, i) => 'W' + i + ',R' + i).join('\n') });
  await env.settle();
  const previousRandom = Math.random;
  let calls = 0;
  Math.random = () => { calls++; return 0; };
  try {
    env.mode.value = 'random';
    env.start(3);
    assert.equal(env.board.children.length, 6);
    assert.equal(calls, 8, 'three selected rows plus five card swaps');
    calls = 0;
    env.start('max');
    assert.equal(env.board.children.length, 2000);
    assert.equal(calls, 2998, '999 row swaps plus 1999 card swaps');
    calls = 0;
    env.mode.value = 'ascending';
    env.start(3);
    assert.equal(calls, 5);
    assert.deepEqual(env.board.children.map(card => card.dataset.value).sort(), ['R0','R1','R2','W0','W1','W2']);
  } finally {
    Math.random = previousRandom;
  }
});

test('missing pair data still refuses game start before shuffling', async () => {
  const env = await boot({ deferDefaultFetch: true });
  env.start(1);
  assert.equal(env.board.children.length, 0);
  assert.ok(env.alerts.some(message => message.includes('ペアデータが読み込まれていません')));
});

test('settings storage denial preserves active controls and permits recovery', async () => {
  const emitted = [];
  const previousLog = console.log, previousWarn = console.warn;
  console.log = (...values) => emitted.push(values);
  console.warn = (...values) => emitted.push(values);
  try {
    const env = await boot({ defaultPairText: 'A,1\n', denyStorageRead: true });
    env.start(1);
    assert.equal(env.board.children.length, 2, 'read denial must not prevent gameplay');
    const font = env.document.getElementById('set-font-size');
    const saveButton = env.document.getElementById('save-settings');
    const settingsFile = env.document.getElementById('load-settings-file');
    assert.match(JSON.stringify(emitted), /設定の読み込みに失敗しました/);
    assert.doesNotMatch(emitted.flat().map(String).join('\n'), /PRIVATE_STORAGE_READ_SENTINEL/);
    const workingSetItem = localStorage.setItem;
    font.value = '20';
    let lastSaved = null;
    localStorage.setItem = (key, value) => { lastSaved = value; workingSetItem(key, value); };
    saveButton.click();
    const previousSaved = lastSaved;
    localStorage.setItem = () => { throw new Error('PRIVATE_STORAGE_WRITE_SENTINEL'); };
    env.alerts.length = 0;
    emitted.length = 0;

    font.value = '22';
    assert.doesNotThrow(() => saveButton.click());
    assert.match(env.alerts.at(-1), /保存できませんでした/);
    assert.ok(!env.alerts.includes('設定を保存しました'));
    assert.doesNotThrow(() => font.dispatch('change'));
    assert.equal(String(font.value), '22');
    const beforeImportAlerts = env.alerts.length;
    settingsFile.files = [{ content: 'fontSize = 24\n' }];
    assert.doesNotThrow(() => settingsFile.dispatch('change'));
    assert.equal(String(font.value), '24');
    assert.equal(env.alerts.length, beforeImportAlerts + 1);
    assert.match(env.alerts.at(-1), /保存できませんでした/);
    assert.equal(lastSaved, previousSaved);
    assert.equal(env.storage.get('memorySettings'), previousSaved);
    const failedLogs = emitted.flat().map(String).join('\n');
    assert.match(failedLogs, /設定の保存に失敗しました/);
    assert.doesNotMatch(failedLogs, /設定を保存しました|設定変更を検知して保存|PRIVATE_STORAGE_WRITE_SENTINEL/);

    localStorage.setItem = (key, value) => { lastSaved = value; workingSetItem(key, value); };
    saveButton.click();
    assert.equal(JSON.parse(lastSaved).fontSize, 24);
    assert.equal(env.alerts.at(-1), '設定を保存しました');
  } finally {
    console.log = previousLog;
    console.warn = previousWarn;
  }
});

test('sparse pair sampling preserves exact dense shuffle order with only selected source reads', async () => {
  const source = await fs.readFile(path.join(ROOT, 'main.js'), 'utf8');
  const snippet = source.slice(source.indexOf('function shuffledCopy('), source.indexOf('function logUserAction('));
  const actual = random => new Function('Math', snippet + '\nreturn shuffledCopy;')({
    random, floor: Math.floor, max: Math.max, min: Math.min
  });
  function dense(items, count, random) {
    const result = [...items];
    const start = result.length - Math.max(0, Math.min(result.length, count || 0));
    for (let i = result.length - 1; i >= Math.max(1, start); i--) {
      const j = Math.floor(random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return start === 0 ? result : result.slice(start);
  }
  for (const n of [0, 1, 4, 8, 12, 50, 100, 1000]) {
    const items = Object.freeze(Array.from({ length: n }, (_, i) => Object.freeze({ i })));
    for (const k of [0, 1, 3, 50, Math.floor(n / 4), Math.ceil(n / 4), n, n + 1, -1, NaN, 1.5]) {
      for (const seed of [0, 1, 23, 999]) {
        let left = seed, right = seed, oldCalls = 0, newCalls = 0;
        const expected = dense(items, k, () => {
          oldCalls++; left = (Math.imul(left, 1664525) + 1013904223) >>> 0; return left / 4294967296;
        });
        const selected = actual(() => {
          newCalls++; right = (Math.imul(right, 1664525) + 1013904223) >>> 0; return right / 4294967296;
        })(items, k);
        assert.equal(newCalls, oldCalls);
        assert.equal(selected.length, expected.length);
        selected.forEach((item, i) => assert.equal(item, expected[i]));
      }
    }
  }
  let reads = 0;
  const items = new Proxy(Array.from({ length: 10000 }, (_, i) => i), {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^[0-9]+$/.test(key)) reads++;
      return Reflect.get(target, key, receiver);
    }
  });
  const expected = dense(items, 50, () => 0);
  assert.equal(reads, 10000);
  reads = 0;
  assert.deepEqual(actual(() => 0)(items, 50), expected);
  assert.equal(reads, 50);
});
