import test from 'node:test';
import assert from 'node:assert/strict';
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
    this.disabled = false;
    this.files = [];
    this.textContent = '';
    this._innerHTML = '';
    this._id = '';
    this.accept = '';
    this.type = '';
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

  click() {
    if (!this.disabled) this.dispatch('click');
  }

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
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function boot({ defaultPairText = 'A,1\n', deferDefaultFetch = false } = {}) {
  const env = {
    elements: [],
    documentListeners: new Map(),
    windowListeners: new Map(),
    alerts: [],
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
  const useFile = add('input', 'use-file');
  const pairCount = add('select', 'pair-count');
  pairCount.value = 'max';
  const mode = add('select', 'mode');
  mode.value = 'ascending';
  const showRuby = add('input', 'show-ruby');
  showRuby.checked = true;
  const enableTimer = add('input', 'enable-timer');
  enableTimer.checked = true;
  add('button', 'start-game');
  add('div', 'log-area');
  add('div', 'settings-panel');

  const storage = new Map();
  globalThis.document = env.document;
  globalThis.window = {
    innerWidth: 1200,
    addEventListener(type, callback) {
      const callbacks = env.windowListeners.get(type) ?? [];
      callbacks.push(callback);
      env.windowListeners.set(type, callbacks);
    },
  };
  env.dispatchWindow = type => {
    for (const callback of env.windowListeners.get(type) ?? []) callback({ type });
  };
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  globalThis.alert = message => env.alerts.push(message);
  globalThis.setTimeout = callback => {
    callback();
    return 1;
  };
  globalThis.clearTimeout = () => {};
  globalThis.setInterval = () => {
    const id = env.nextInterval++;
    env.intervals.add(id);
    return id;
  };
  globalThis.clearInterval = id => env.intervals.delete(id);
  globalThis.FileReader = class {
    readAsText(file) {
      if (file.readError) {
        this.onerror?.({ target: this });
        return;
      }
      if (file.abortRead) {
        this.onabort?.({ target: this });
        return;
      }
      this.onload?.({ target: { result: file.content ?? '' } });
    }
  };
  globalThis.fetch = async () => {
    if (env.deferredFetch) return env.deferredFetch.promise;
    return { ok: true, text: async () => defaultPairText };
  };

  const moduleUrl = pathToFileURL(path.join(ROOT, 'main.js')).href + `?lifecycle=${++importCounter}`;
  await import(moduleUrl);
  for (const callback of env.documentListeners.get('DOMContentLoaded') ?? []) callback();
  env.settle = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };
  await env.settle();

  env.board = env.document.getElementById('game-board');
  env.fileInput = fileInput;
  env.useFile = useFile;
  env.startButton = env.document.getElementById('start-game');
  env.pairCount = pairCount;
  env.logArea = env.document.getElementById('log-area');
  env.timerDisplay = env.document.getElementById('timer-display');
  env.start = count => {
    env.pairCount.value = String(count);
    env.startButton.click();
  };
  env.enterFileMode = () => {
    env.useFile.checked = true;
    env.useFile.dispatch('change');
  };
  env.selectFile = file => {
    env.fileInput.files = [file];
    env.fileInput.value = 'selected-file.txt';
    env.fileInput.dispatch('change');
  };
  return env;
}

test('final match enters completion state and stops the active timer', async () => {
  const env = await boot();
  env.start(1);
  assert.equal(env.intervals.size, 1, 'timer should be active during the round');

  const [first, second] = env.board.children;
  first.click();
  second.click();

  assert.ok(first.classList.contains('matched'));
  assert.ok(second.classList.contains('matched'));
  assert.equal(env.intervals.size, 0, 'final match must stop the timer');
  assert.equal(env.timerDisplay.textContent, '', 'completed round must clear timer display');
  assert.match(
    env.logArea.children.at(-1)?.textContent ?? '',
    /完了/,
    'completion must be visible to the user',
  );
});

test('game cards use native button semantics for keyboard activation', async () => {
  const env = await boot();
  env.start(1);

  assert.equal(env.board.children.length, 2);
  for (const card of env.board.children) {
    assert.equal(card.tagName, 'BUTTON');
    assert.equal(card.type, 'button');
  }
});

test('completed cards cannot be activated again or interfere with another pair', async () => {
  const env = await boot({ defaultPairText: 'A,1\nB,2\n' });
  env.start(2);

  const firstId = env.board.children[0].dataset.pairId;
  const matched = env.board.children.filter(card => card.dataset.pairId === firstId);
  const remaining = env.board.children.filter(card => card.dataset.pairId !== firstId);
  let boardScans = 0;
  const cards = env.board.children;
  cards[Symbol.iterator] = function () {
    boardScans++;
    return Array.prototype[Symbol.iterator].call(this);
  };
  matched[0].click();
  matched[1].click();
  assert.equal(env.intervals.size, 1, 'a non-final match must keep the timer active');

  // Native keyboard activation reaches the click handler independently of CSS
  // pointer-events. Also check directly dispatched events, even on disabled cards.
  matched[0].click();
  matched[0].dispatch('click');
  remaining[0].click();
  matched[1].dispatch('click');
  remaining[1].click();
  remaining[0].dispatch('click');
  remaining[1].dispatch('click');
  assert.equal(boardScans, 0, 'completion must not enumerate/copy the entire board');
  delete cards[Symbol.iterator];
  assert.equal(env.logArea.children.filter(entry => entry.textContent.includes('ゲーム完了')).length, 1,
    'completion must be emitted exactly once');

  assert.ok(matched.every(card => card.disabled), 'matched buttons must leave the tab/activation path');
  assert.ok(matched.every(card => card.classList.contains('flipped')), 'completed cards must remain flipped');
  assert.ok(remaining.every(card => card.classList.contains('matched')), 'the next pair must complete normally');
  assert.equal(env.intervals.size, 0, 'the final pair must still stop the timer');
  assert.match(env.logArea.children.at(-1)?.textContent ?? '', /完了/);
  env.start(2);
  assert.ok(env.board.children.every(card => !card.disabled), 'a new round must remain fully operable');
  assert.equal(env.intervals.size, 1, 'a new round must restart the timer');
});

test('pending default pair load disables Start without reporting a hard error', async () => {
  const env = await boot({ deferDefaultFetch: true });

  assert.equal(env.startButton.disabled, true);
  assert.match(env.startButton.textContent, /読み込み/);
  env.startButton.click();
  assert.deepEqual(env.alerts, []);

  env.deferredFetch.resolve({ ok: true, text: async () => 'A,1\n' });
  await env.settle();
  assert.equal(env.startButton.disabled, false);
  assert.equal(env.startButton.textContent, 'Start Game');
});

test('resize recomputes board columns without replacing current card state', async () => {
  const env = await boot({ defaultPairText: 'A,1\nB,2\n' });
  env.start(2);
  assert.equal(env.board.style.gridTemplateColumns, 'repeat(7, 1fr)');

  const pairId = env.board.children[0].dataset.pairId;
  const pairCards = env.board.children.filter(card => card.dataset.pairId === pairId);
  pairCards[0].click();
  pairCards[1].click();
  assert.ok(pairCards.every(card => card.classList.contains('matched')));
  const cardsBeforeResize = [...env.board.children];

  window.innerWidth = 400;
  env.dispatchWindow('resize');

  assert.equal(env.board.style.gridTemplateColumns, 'repeat(2, 1fr)');
  assert.deepEqual(env.board.children, cardsBeforeResize, 'resize must not rebuild the round');
  assert.ok(pairCards.every(card => card.classList.contains('matched')), 'matched state must survive relayout');
});

for (const [name, file] of [
  ['read error', { readError: true }],
  ['read abort', { abortRead: true }],
]) {
  test(`external pair file ${name} is visible and returns to retryable state`, async () => {
    const env = await boot();
    env.enterFileMode();
    env.selectFile(file);

    assert.equal(env.startButton.disabled, true);
    assert.equal(env.startButton.textContent, 'ファイルを選択');
    assert.equal(env.fileInput.value, '', 'failed file must be reset so the same path can be retried');
    assert.match(env.alerts.at(-1) ?? '', /読み込み.*(?:失敗|中断)/);
  });
}
