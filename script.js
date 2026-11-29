(function () {
"use strict";

// Board = list of 81 numbers 
const $ = (id) => document.getElementById(id);
const HINTS = { easy: 6, medium: 4, hard: 2 };
const KEEP = { easy: 40, medium: 32, hard: 26 }; // numbers left on the board

let puzzle = [], solution = [], startPuzzle = [], history = [], marks = [], cells = [];
let selected = -1, elapsed = 0, lastTick = 0, timerId = null;
let paused = false, inGame = false, solved = false, notesMode = false, scareRunning = false;
let hintsLeft = 0, difficultyNow = "easy", confirmAction = null;
let winTimer, countTimer, audioCtx = null;
let partySound = null, partyRunning = false, partyTimer;

// ---------- SUDOKU LOGIC ----------

const rowOf = (i) => Math.floor(i / 9);
const colOf = (i) => i % 9;
const boxOf = (i) => Math.floor(rowOf(i) / 3) * 3 + Math.floor(colOf(i) / 3);
const arePeers = (a, b) =>
  a !== b && (rowOf(a) === rowOf(b) || colOf(a) === colOf(b) || boxOf(a) === boxOf(b));

// peers[i] = the 20 cells sharing a row, column or box with cell i
const ALL = [...Array(81).keys()];
const peers = ALL.map((i) => ALL.filter((o) => arePeers(i, o)));

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const isSafe = (board, i, n) => peers[i].every((p) => board[p] !== n);

// Fills the board by trying numbers and going back when stuck
function solveBoard(board) {
  const i = board.indexOf(0);
  if (i === -1) return true;
  for (const n of shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9])) {
    if (isSafe(board, i, n)) {
      board[i] = n;
      if (solveBoard(board)) return true;
      board[i] = 0;
    }
  }
  return false;
}

function generateComplete() {
  const board = new Array(81).fill(0);
  for (let box = 0; box < 3; box++) { // fill the 3 diagonal boxes first
    const nums = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    for (let k = 0; k < 9; k++) {
      board[(box * 3 + Math.floor(k / 3)) * 9 + box * 3 + (k % 3)] = nums[k];
    }
  }
  solveBoard(board);
  return board;
}

// Counts solutions, stopping at "limit"
function countSolutions(board, limit) {
  const i = board.indexOf(0);
  if (i === -1) return 1;
  let count = 0;
  for (let n = 1; n <= 9 && count < limit; n++) {
    if (isSafe(board, i, n)) {
      board[i] = n;
      count += countSolutions(board, limit);
      board[i] = 0;
    }
  }
  return count;
}

// Removes numbers while the puzzle still has exactly one solution
function makePuzzle(full, difficulty) {
  const board = full.slice();
  let toRemove = 81 - (KEEP[difficulty] || 32);
  for (const i of shuffle(ALL)) {
    if (toRemove === 0) break;
    const old = board[i];
    board[i] = 0;
    if (countSolutions(board.slice(), 2) === 1) toRemove--;
    else board[i] = old;
  }
  return board;
}

// ---------- SCREENS AND THEMES ----------

function showScreen(id) {
  ["screen-start", "screen-game", "screen-intro", "screen-scare"].forEach((s) =>
    $(s).classList.toggle("active", s === id));
  updateDontClick();
}

function updateDontClick() {
  $("dontClick").hidden = !(document.body.dataset.theme === "horror" && $("screen-game").classList.contains("active"));
}

let videoTheme = "";
function updateVideos(theme) {
  if (theme === videoTheme) return;
  videoTheme = theme;
  document.querySelectorAll(".video-slot").forEach((slot) => {
    const video = slot.querySelector("video");
    slot.classList.remove("empty");
    if (theme === "gaming") { // the gaming theme has no videos
      video.removeAttribute("src");
      video.load();
    } else {
      video.src = "images/" + theme + "-" + slot.dataset.side + ".mp4";
    }
  });
}

function setTheme(theme) {
  document.body.dataset.theme = theme;
  try { localStorage.setItem("sudoku-theme", theme); } catch (e) {}
  document.querySelectorAll("[data-theme-btn]").forEach((b) =>
    b.classList.toggle("on", b.dataset.themeBtn === theme));
  updateVideos(theme);
  if (theme !== "party" && partyRunning) stopParty();
  updateDontClick();
}

// ---------- TIMER ----------

function formatTime(ms) {
  const s = Math.floor(ms / 1000);
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

function startTimer() {
  stopTimer();
  lastTick = Date.now();
  timerId = setInterval(() => {
    const now = Date.now();
    elapsed += now - lastTick;
    lastTick = now;
    $("timer").textContent = formatTime(elapsed);
  }, 250);
}

function stopTimer() {
  clearInterval(timerId);
  timerId = null;
}

function setPaused(on) {
  if (solved || !inGame) return;
  paused = on;
  $("pauseOverlay").hidden = !on;
  $("pauseBtn").innerHTML = on ? "&#9654;" : "&#10074;&#10074;";
  if (on) stopTimer(); else startTimer();
}

// ---------- DRAWING THE BOARD ----------

function buildBoard() {
  $("board").innerHTML = "";
  cells = ALL.map((i) => {
    const cell = document.createElement("div");
    cell.className = "cell r" + rowOf(i) + " c" + colOf(i);
    cell.setAttribute("role", "gridcell");
    cell.addEventListener("click", () => { selected = i; render(); });
    $("board").appendChild(cell);
    return cell;
  });
}

// If the board is edited with the browser inspector, put it back
let repairing = false;
new MutationObserver(() => {
  if (repairing || !inGame) return;
  repairing = true;
  if ($("board").children.length !== 81 || cells.some((c) => c.parentNode !== $("board"))) buildBoard();
  render();
  repairing = false;
}).observe($("board"), { childList: true, subtree: true, characterData: true, attributes: true });

const hasConflict = (i) => peers[i].some((p) => puzzle[p] === puzzle[i]);

// Shows the big number or the small pencil notes 
function drawCell(cell, value, bits) {
  let text = "";
  if (value) text = String(value);
  else if (bits) for (let n = 1; n <= 9; n++) if (bits & (1 << n)) text += n;
  const showMarks = !value && !!bits;
  if (cell.textContent === text && cell.children.length === (showMarks ? 1 : 0)) return;
  cell.textContent = "";
  if (!showMarks) { cell.textContent = text; return; }
  const grid = document.createElement("span");
  grid.className = "marks";
  for (let n = 1; n <= 9; n++) {
    const mark = document.createElement("i");
    mark.textContent = bits & (1 << n) ? n : "";
    grid.appendChild(mark);
  }
  cell.appendChild(grid);
}

function render() {
  const selectedValue = selected === -1 ? 0 : puzzle[selected];
  cells.forEach((cell, i) => {
    const given = startPuzzle[i] !== 0;
    if (given) puzzle[i] = startPuzzle[i]; // given numbers never change
    const v = puzzle[i];
    cell.classList.toggle("given", given);
    cell.classList.toggle("user", !given && v !== 0);
    cell.classList.toggle("sel", i === selected);
    cell.classList.toggle("peer", selected !== -1 && arePeers(selected, i));
    cell.classList.toggle("same", selectedValue !== 0 && v === selectedValue && i !== selected);
    cell.classList.toggle("conflict", v !== 0 && !given && hasConflict(i));
    drawCell(cell, v, marks[i]);
  });
  $("undoBtn").disabled = history.length === 0;
}

const clearWrong = () => cells.forEach((c) => c.classList.remove("wrong"));
const say = (text) => { $("msg").textContent = text; };

// ---------- PLAYER INPUT ----------

const canEdit = () => inGame && !paused && !solved && selected !== -1 && startPuzzle[selected] === 0;
const pushHistory = () => history.push({ p: puzzle.slice(), m: marks.slice() });

// Puts a number in a cell, clears its notes and removes it from its peers' notes
function placeValue(i, n) {
  puzzle[i] = n;
  marks[i] = 0;
  if (n) peers[i].forEach((p) => { marks[p] &= ~(1 << n); });
}

function inputNumber(n) {
  if (!canEdit()) return;
  say("");
  clearWrong();
  if (notesMode) {
    if (puzzle[selected] !== 0) return say("Erase the number first to write notes.");
    pushHistory();
    marks[selected] ^= 1 << n; // add or remove this note
    return render();
  }
  pushHistory();
  if (puzzle[selected] === n) puzzle[selected] = 0; // same number again removes it
  else placeValue(selected, n);
  render();
  checkWin();
}

function erase() {
  if (!canEdit() || (puzzle[selected] === 0 && marks[selected] === 0)) return;
  pushHistory();
  puzzle[selected] = 0;
  marks[selected] = 0;
  clearWrong();
  render();
}

function undo() {
  if (!history.length || paused || solved) return;
  const last = history.pop();
  puzzle = last.p;
  marks = last.m;
  clearWrong();
  render();
}

function setNotesMode(on) {
  notesMode = on;
  $("notesModeBtn").textContent = "Notes mode: " + (on ? "ON" : "OFF");
  $("notesModeBtn").classList.toggle("dark", on);
  $("notesModeBtn").setAttribute("aria-pressed", String(on));
}

function checkWin() {
  if (!inGame || solved || puzzle.some((v, i) => v !== solution[i])) return;
  solved = true;
  stopTimer();
  $("winText").textContent = "You win! Solved in " + formatTime(elapsed);
  $("winOverlay").hidden = false;
  let left = 5;
  const showLeft = () => { $("winCount").textContent = "Back to menu in " + left + "s"; };
  showLeft();
  clearInterval(countTimer);
  countTimer = setInterval(() => { if (--left > 0) showLeft(); }, 1000);
  clearTimeout(winTimer);
  winTimer = setTimeout(backToStart, 5000);
}

function checkMistakes() {
  if (!inGame || paused || solved) return;
  let wrong = 0, empty = 0;
  puzzle.forEach((v, i) => {
    if (v === 0) empty++;
    else if (v !== solution[i]) { wrong++; cells[i].classList.add("wrong"); }
  });
  say(wrong ? wrong + " wrong cell" + (wrong > 1 ? "s" : "") + " marked."
    : empty ? "No mistakes so far. " + empty + " cells left." : "");
}

function updateHintButton() {
  $("hintBtn").textContent = "Hint (" + hintsLeft + ")";
  $("hintBtn").disabled = hintsLeft <= 0;
}

function giveHint() {
  if (!inGame || paused || solved) return;
  if (hintsLeft <= 0) return say("No hints left.");
  let target = -1;
  if (canEdit() && puzzle[selected] !== solution[selected]) {
    target = selected;
  } else {
    const options = ALL.filter((i) => startPuzzle[i] === 0 && puzzle[i] !== solution[i]);
    if (options.length) target = options[Math.floor(Math.random() * options.length)];
  }
  if (target === -1) return;
  clearWrong();
  pushHistory();
  placeValue(target, solution[target]);
  selected = target;
  hintsLeft--;
  updateHintButton();
  say("Hint used. " + hintsLeft + " left.");
  render();
  checkWin();
}

function resetPuzzle() {
  if (!inGame || solved) return;
  puzzle = startPuzzle.slice();
  marks = new Array(81).fill(0);
  history = [];
  elapsed = 0;
  $("timer").textContent = "0:00";
  clearWrong();
  say("Puzzle reset.");
  render();
  if (!paused) startTimer();
}

function solvePuzzle() {
  if (!inGame || solved) return;
  puzzle = solution.slice();
  marks = new Array(81).fill(0);
  history = [];
  solved = true;
  stopTimer();
  clearWrong();
  render();
  say("Puzzle solved for you.");
}

// ---------- GAME FLOW ----------

function startGame(difficulty) {
  clearTimeout(winTimer);
  clearInterval(countTimer);
  $("loading").hidden = false;
  setTimeout(() => { // small delay so "Building your puzzle…" shows
    solution = generateComplete();
    puzzle = makePuzzle(solution, difficulty);
    startPuzzle = Object.freeze(puzzle.slice());
    marks = new Array(81).fill(0);
    history = [];
    setNotesMode(false);
    difficultyNow = difficulty;
    hintsLeft = HINTS[difficulty] || 4;
    updateHintButton();
    selected = -1;
    solved = paused = false;
    inGame = true;
    elapsed = 0;
    $("timer").textContent = "0:00";
    $("diffLabel").textContent = difficulty;
    $("pauseOverlay").hidden = true;
    $("winOverlay").hidden = true;
    $("notes").value = "";
    $("pauseBtn").innerHTML = "&#10074;&#10074;";
    say("");
    buildBoard();
    render();
    showScreen("screen-game");
    startTimer();
    $("loading").hidden = true;
  }, 30);
}

function backToStart() {
  closeConfirm();
  clearTimeout(winTimer);
  clearInterval(countTimer);
  $("winOverlay").hidden = true;
  stopTimer();
  inGame = false;
  showScreen("screen-start");
}

function askConfirm(text, action) {
  confirmAction = action;
  $("confirmText").textContent = text;
  $("confirmOverlay").hidden = false;
}

function closeConfirm() {
  confirmAction = null;
  $("confirmOverlay").hidden = true;
}

// ---------- BUTTONS ----------

document.querySelectorAll("[data-theme-btn]").forEach((b) =>
  b.addEventListener("click", () => setTheme(b.dataset.themeBtn)));
document.querySelectorAll(".diff-btn").forEach((b) =>
  b.addEventListener("click", () => startGame(b.dataset.diff)));
document.querySelectorAll(".num[data-n]").forEach((b) =>
  b.addEventListener("click", () => inputNumber(Number(b.dataset.n))));

$("backBtn").addEventListener("click", backToStart);
$("winBtn").addEventListener("click", backToStart);
$("pauseBtn").addEventListener("click", () => setPaused(!paused));
$("resumeBtn").addEventListener("click", () => setPaused(false));
$("undoBtn").addEventListener("click", undo);
$("eraseBtn").addEventListener("click", erase);
$("checkBtn").addEventListener("click", checkMistakes);
$("solveBtn").addEventListener("click", solvePuzzle);
$("hintBtn").addEventListener("click", giveHint);
$("notesModeBtn").addEventListener("click", () => setNotesMode(!notesMode));
$("resetBtn").addEventListener("click", () => {
  if (inGame && !solved && !paused) askConfirm("Reset the puzzle? Your progress and timer will be cleared.", resetPuzzle);
});
$("newBtn").addEventListener("click", () => {
  if (inGame && !paused) askConfirm("Start a new game? Your current puzzle will be lost.", () => { stopTimer(); startGame(difficultyNow); });
});
$("confirmYes").addEventListener("click", () => {
  const action = confirmAction;
  closeConfirm();
  if (action) action();
});
$("confirmNo").addEventListener("click", closeConfirm);

// "Don't click" 

function getAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === "suspended") audioCtx.resume();
  return audioCtx;
}

function playScreech() {
  try {
    const ctx = getAudio(), t = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.value = 0.7;
    master.connect(ctx.destination);

    // filtered noise that fades out
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 1.4, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 2500;
    filter.Q.value = 0.6;
    noise.connect(filter);
    filter.connect(master);
    noise.start(t);

    // three screaming tones that rise and then fall
    [1, 1.5, 2.01].forEach((m, i) => {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? "sawtooth" : "square";
      osc.frequency.setValueAtTime(700 * m, t);
      osc.frequency.exponentialRampToValueAtTime(1800 * m, t + 0.3);
      osc.frequency.exponentialRampToValueAtTime(300 * m, t + 1.4);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.25, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 1.4);
      osc.connect(gain);
      gain.connect(master);
      osc.start(t);
      osc.stop(t + 1.4);
    });
  } catch (e) {}
}

// the scare image stays hidden if the file is missing
const scareImage = new Image();
scareImage.onload = () => { $("scareImg").src = scareImage.src; $("scareImg").hidden = false; };
scareImage.src = "images/intro/breach/intro.webp";

$("dontClick").addEventListener("click", () => {
  if (scareRunning) return;
  scareRunning = true;
  try { getAudio(); } catch (e) {}

  const wasPlaying = inGame && !paused && !solved;
  if (wasPlaying) stopTimer(); // pause the timer while the scare plays

  const presents = $("presents"); // restart the intro text animation
  presents.style.animation = "none";
  void presents.offsetWidth;
  presents.style.animation = "";
  showScreen("screen-intro");

  setTimeout(() => {
    showScreen("screen-scare");
    playScreech();
    if (navigator.vibrate) navigator.vibrate([200, 80, 300]);
  }, 3600);

  setTimeout(() => {
    showScreen("screen-game");
    if (wasPlaying) startTimer();
    scareRunning = false;
  }, 5300);
});

// PARTY

function stopParty() {
  clearTimeout(partyTimer);
  if (partySound) { partySound.pause(); partySound.currentTime = 0; }
  $("rgbOverlay").classList.remove("on");
  $("rgbOverlay").hidden = true;
  $("partyBtn").disabled = false;
  partyRunning = false;
}

$("partyBtn").addEventListener("click", () => {
  if (partyRunning) return;
  partyRunning = true;
  $("partyBtn").disabled = true;
  try {
    partySound = new Audio("images/party.mp3");
    partySound.play().catch(() => {});
  } catch (e) {}
  const overlay = $("rgbOverlay"); // 7 seconds of rgb
  overlay.hidden = false;
  overlay.classList.remove("on");
  void overlay.offsetWidth; // restart the animation
  overlay.classList.add("on");
  partyTimer = setTimeout(stopParty, 6500);
});

// vedios

// Unable to control the videos
document.querySelectorAll(".video-slot video").forEach((video) => {
  video.controls = false;
  video.addEventListener("contextmenu", (e) => e.preventDefault());
  video.addEventListener("pause", () => {
    if (!video.ended && !document.hidden && video.getAttribute("src")) video.play().catch(() => {});
  });
  video.addEventListener("volumechange", () => { video.muted = true; video.volume = 0; });
  video.addEventListener("error", () => video.parentNode.classList.add("empty"));
});

// ---------- START ----------

let saved = "gaming";
try { saved = localStorage.getItem("sudoku-theme"); } catch (e) {}
setTheme(saved === "party" || saved === "horror" ? saved : "gaming");

})();
