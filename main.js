import { renderRubyToElement } from './ruby.js';
import { setupSettingsPanel, getCurrentSettings } from './settings-panel.js';

let pairs = [];
let fileLoaded = false;
let pairLoadGeneration = 0;
const DEBUG = true;

const board = document.getElementById('game-board');
const fileInput = document.getElementById('file-input');
const useFileCheckbox = document.getElementById('use-file');
const pairCountSelect = document.getElementById('pair-count');
const startButton = document.getElementById('start-game');
const logArea = document.getElementById('log-area');

const timerDisplay = document.createElement('span');
timerDisplay.id = 'timer-display';
timerDisplay.style.marginLeft = '20px';
timerDisplay.style.display = 'inline-block';
timerDisplay.style.fontSize = '16px';
timerDisplay.style.fontWeight = 'bold';
document.getElementById('controls').appendChild(timerDisplay);

const enumTimerMode = {
  OFF: 'off',
  COUNTDOWN: 'countdown',
  UP: 'up'
};

let timerInterval;
let timeCounter = 0;
let currentTimerMode = enumTimerMode.OFF;
let settings = {};
let revertTimeout = null;
let remainingPairs = 0;

function logDebug(message, ...optional) {
  if (DEBUG) console.log(`[DEBUG] ${message}`, ...optional);
}

// Fisher–Yates: 比較関数に乱数を渡さず、元のペア配列を破壊しない。
function shuffledCopy(items, count = items.length) {
  const selectedCount = Math.max(0, Math.min(items.length, count || 0));
  if (selectedCount === 0) return [];
  const start = items.length - selectedCount;
  // 少数抽出では全件をコピーせず、未確定領域の交換位置だけを記録する。
  // 末尾から確定する順序と乱数消費は密配列のFisher–Yatesと同じ。
  if (Number.isInteger(selectedCount) && selectedCount * 4 <= items.length) {
    const moved = new Map();
    const selected = new Array(selectedCount);
    for (let i = items.length - 1; i >= start; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      selected[i - start] = items[moved.get(j) ?? j];
      if (j !== i) moved.set(j, moved.get(i) ?? i);
      moved.delete(i);
    }
    return selected;
  }
  const result = [...items];
  // 末尾の確定済み領域だけで必要数の一様な非復元抽出が成立する。
  for (let i = result.length - 1; i >= Math.max(1, start); i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return start === 0 ? result : result.slice(start);
}

function logUserAction(text) {
  const entry = document.createElement('div');
  entry.textContent = text;
  logArea.appendChild(entry);
  logArea.scrollTop = logArea.scrollHeight;
}

function setPairLoadState(state) {
  if (state === 'loading') {
    startButton.disabled = true;
    startButton.textContent = '読み込み中...';
    return;
  }
  if (state === 'waiting-file') {
    startButton.disabled = true;
    startButton.textContent = 'ファイルを選択';
    return;
  }
  startButton.disabled = false;
  startButton.textContent = 'Start Game';
}

function updateBoardColumns() {
  const columns = Math.max(2, Math.min(10, Math.floor(window.innerWidth / 170)));
  board.style.gridTemplateColumns = `repeat(${columns}, 1fr)`;
}

function stopTimer() {
  clearInterval(timerInterval);
  timerInterval = undefined;
  currentTimerMode = enumTimerMode.OFF;
  timeCounter = 0;
  timerDisplay.textContent = '';
}

function startTimer(mode) {
  stopTimer();
  currentTimerMode = mode;
  timeCounter = mode === enumTimerMode.COUNTDOWN ? settings.countdownSeconds : 0;
  updateTimerDisplay();

  timerInterval = setInterval(() => {
    if (mode === enumTimerMode.COUNTDOWN) {
      timeCounter--;
      updateTimerDisplay();
      if (timeCounter <= 0) {
        clearInterval(timerInterval);
        timerInterval = undefined;
        alert('時間切れ！');
      }
    } else if (mode === enumTimerMode.UP) {
      timeCounter++;
      updateTimerDisplay();
    }
  }, 1000);
}

function updateTimerDisplay() {
  if (currentTimerMode === enumTimerMode.OFF) {
    timerDisplay.textContent = '';
    return;
  }
  if (currentTimerMode === enumTimerMode.COUNTDOWN) {
    timerDisplay.textContent = `⏱️ 残り: ${timeCounter}s`;
  } else {
    timerDisplay.textContent = `🕒 経過: ${timeCounter}s`;
  }
}

function parsePairs(text) {
  const source = String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let fieldWasQuoted = false;
  let afterQuote = false;
  let physicalLine = 1;
  let recordLine = 1;

  const fail = message => {
    throw new Error(`CSV ${recordLine}行目: ${message}`);
  };
  const pushField = () => {
    row.push(fieldWasQuoted ? field : field.trim());
    field = '';
    fieldWasQuoted = false;
    afterQuote = false;
  };
  const pushRecord = () => {
    const wasQuoted = fieldWasQuoted;
    pushField();
    const isBlank = row.length === 1 && row[0] === '' && !wasQuoted;
    if (!isBlank) {
      if (row.length !== 2) fail('2列である必要があります');
      records.push(row);
    }
    row = [];
    recordLine = physicalLine + 1;
  };

  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (inQuotes) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        field += char;
        if (char === '\n') physicalLine++;
      }
      continue;
    }
    if (afterQuote) {
      if (char === ',') {
        pushField();
      } else if (char === '\n') {
        pushRecord();
        physicalLine++;
      } else if (char !== ' ' && char !== '\t') {
        fail('引用符の後に不正な文字があります');
      }
      continue;
    }
    if (char === ',') {
      pushField();
    } else if (char === '\n') {
      pushRecord();
      physicalLine++;
    } else if (char === '"') {
      if (field.trim() !== '') fail('引用符はフィールド先頭でのみ使用できます');
      field = '';
      fieldWasQuoted = true;
      inQuotes = true;
    } else {
      field += char;
    }
  }

  if (inQuotes) fail('引用符が閉じられていません');
  if (afterQuote || field !== '' || row.length > 0) pushRecord();
  return records;
}

function parsePairsWithRuby(text) {
  return parsePairs(text);
}

function loadDefaultPairs() {
  const generation = ++pairLoadGeneration;
  fileLoaded = false;
  setPairLoadState('loading');
  fetch('pair.txt')
    .then(response => {
      if (!response.ok) throw new Error('ファイルの取得に失敗しました');
      return response.text();
    })
    .then(text => {
      if (generation !== pairLoadGeneration || useFileCheckbox.checked) return;
      pairs = parsePairsWithRuby(text);
      fileLoaded = true;
      setPairLoadState('ready');
      logDebug('pair.txt を読み込みました', { pairCount: pairs.length });
    })
    .catch(err => {
      if (generation !== pairLoadGeneration || useFileCheckbox.checked) return;
      // 通信エラーに入力やURLの情報が含まれていてもログへ出さない。
      console.warn('pair.txt の読み込みに失敗。フォールバックに切り替えます');
      const fallbackText = `｜洋弓《ようきゅう》,アーチェリー\n｜氷球《ひょうきゅう》,アイスホッケー`;
      pairs = parsePairsWithRuby(fallbackText);
      fileLoaded = true;
      setPairLoadState('ready');
      logDebug('フォールバックペアを使用', { pairCount: pairs.length });
    });
}

function resetBoard() {
  firstCard = null;
  lockBoard = false;
}

function completeRound() {
  stopTimer();
  logUserAction('✅ ゲーム完了！');
}

function setupBoard(gamePairs) {
  if (revertTimeout !== null) {
    clearTimeout(revertTimeout);
    revertTimeout = null;
  }
  resetBoard();
  remainingPairs = gamePairs.length / 2;
  stopTimer();
  board.innerHTML = '';

  board.style.display = 'grid';
  updateBoardColumns();

  gamePairs.forEach(cardData => {
    const card = document.createElement('button');
    card.type = 'button';
    card.classList.add('card');
    card.dataset.pairId = cardData.pairId;
    card.dataset.value = cardData.value;

    const cardText = document.createElement('span');
    cardText.classList.add('card-text');
    cardText.style.fontSize = settings.fontSize + 'px';

    renderRubyToElement(cardText, cardData.value, settings.showRuby);

    card.appendChild(cardText);
    card.addEventListener('click', handleCardClick);
    board.appendChild(card);
  });

  logDebug('描画完了', { cardCount: gamePairs.length });
  if (settings.timerEnabled && (settings.countdownSeconds > 0 || settings.alwaysShowTime)) {
    startTimer(settings.countdownSeconds > 0 ? enumTimerMode.COUNTDOWN : enumTimerMode.UP);
  }
}

let firstCard = null;
let lockBoard = false;

function handleCardClick(e) {
  if (lockBoard || remainingPairs === 0) return;
  const card = e.currentTarget;
  if (card.classList.contains('matched') || card.classList.contains('removed')) return;

  if (!card.classList.contains('flipped')) {
    card.classList.add('flipped');
    logUserAction(`🃏 選択: ${card.dataset.value}`);
  }

  if (firstCard === card) return;

  if (!firstCard) {
    firstCard = card;
  } else if (firstCard.dataset.pairId === card.dataset.pairId && firstCard !== card) {
    const matchedFirst = firstCard;
    const matchedSecond = card;
    matchedFirst.classList.add('matched');
    matchedSecond.classList.add('matched');
    matchedFirst.disabled = true;
    matchedSecond.disabled = true;

    if (settings.pairRemoveMode === 'hide') {
      setTimeout(() => {
        matchedFirst.innerHTML = '';
        matchedSecond.innerHTML = '';
        matchedFirst.classList.add('removed');
        matchedSecond.classList.add('removed');
      }, 300);
    }

    resetBoard();
    remainingPairs--;
    if (remainingPairs === 0) completeRound();
  } else {
    const previousCard = firstCard;
    lockBoard = true;
    revertTimeout = setTimeout(() => {
      previousCard.classList.remove('flipped');
      card.classList.remove('flipped');
      revertTimeout = null;
      resetBoard();
    }, settings.revertDelay);
  }
}

// 初期設定
for (let i = 1; i <= 50; i++) {
  const option = document.createElement('option');
  option.value = i;
  option.textContent = i;
  pairCountSelect.appendChild(option);
}

useFileCheckbox.addEventListener('change', (e) => {
  const useFile = e.target.checked;
  fileInput.style.display = useFile ? 'inline' : 'none';
  fileInput.value = '';

  if (useFile) {
    pairLoadGeneration++;
    pairs = [];
    fileLoaded = false;
    setPairLoadState('waiting-file');
    logDebug('ファイルモードへ切替：ペア初期化');
  } else {
    loadDefaultPairs();
  }
});

function recoverFromFileReadFailure(generation, message) {
  if (generation !== pairLoadGeneration || !useFileCheckbox.checked) return;
  fileLoaded = false;
  fileInput.value = '';
  setPairLoadState('waiting-file');
  alert(message);
}

fileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const previousPairs = pairs;
  const previousFileLoaded = fileLoaded;
  const generation = ++pairLoadGeneration;
  fileLoaded = false;
  setPairLoadState('loading');
  const reader = new FileReader();
  reader.onload = (event) => {
    if (generation !== pairLoadGeneration || !useFileCheckbox.checked) return;
    const result = event.target.result;
    logDebug('ファイル読込成功');
    try {
      const parsed = parsePairsWithRuby(result);
      if (parsed.length === 0) throw new Error('有効なペアが含まれていません');
      pairs = parsed;
      fileLoaded = true;
      setPairLoadState('ready');
      logDebug('ファイルからペア読み込み成功', { pairCount: pairs.length });
    } catch (error) {
      pairs = previousPairs;
      fileLoaded = previousFileLoaded && previousPairs.length > 0;
      fileInput.value = '';
      setPairLoadState(fileLoaded ? 'ready' : 'waiting-file');
      const detail = error instanceof Error ? error.message : String(error);
      alert(`ペアファイルの形式が不正です: ${detail}`);
    }
  };
  reader.onerror = () => {
    recoverFromFileReadFailure(generation, 'ファイルの読み込みに失敗しました。もう一度選択してください。');
  };
  reader.onabort = () => {
    recoverFromFileReadFailure(generation, 'ファイルの読み込みが中断されました。もう一度選択してください。');
  };
  reader.readAsText(file);
});

document.addEventListener('DOMContentLoaded', () => {
  if (!useFileCheckbox.checked) {
    loadDefaultPairs();
    fileInput.style.display = 'none';
  } else {
    fileInput.style.display = 'inline';
    setPairLoadState('waiting-file');
  }
  setupSettingsPanel();
  settings = getCurrentSettings();
});

window.addEventListener('resize', updateBoardColumns);

startButton.addEventListener('click', () => {
  settings = getCurrentSettings();

  const mode = document.getElementById('mode').value;
  const pairCountValue = pairCountSelect.value;

  logDebug('ゲーム開始ボタン押下', {
    mode,
    pairCountValue,
    pairCount: pairs.length,
    fileLoaded
  });

  if (!fileLoaded || !pairs || pairs.length === 0) {
    alert('ペアデータが読み込まれていません');
    return;
  }

  let pairCount = pairs.length;
  if (pairCountValue !== 'max') {
    pairCount = parseInt(pairCountValue);
  }

  if (pairs.length < pairCount) {
    alert('Not enough pairs available!');
    return;
  }

  let selectedPairs;
  if (mode === 'ascending') {
    selectedPairs = pairs.slice(0, pairCount);
  } else {
    selectedPairs = shuffledCopy(pairs, pairCount);
  }

  const gamePairs = selectedPairs.flatMap(([word, reading], pairIndex) => {
    const pairId = `pair-${pairIndex}`;
    return [
      { value: word, reading, pairId },
      { value: reading, reading: word, pairId }
    ];
  });

  setupBoard(shuffledCopy(gamePairs));
});
