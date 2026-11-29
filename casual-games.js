const winningLines = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

export function createTicTacToe() {
  return { board: Array(9).fill(null), turn: 0, winner: null, winningLine: null };
}

export function playTicTacToe(state, player, move) {
  const cell = move?.cell;
  if ((player !== 0 && player !== 1) || state?.turn !== player || !Array.isArray(state.board)
    || state.board.length !== 9 || !Number.isInteger(cell) || cell < 0 || cell > 8 || state.board[cell] !== null) return null;

  const board = state.board.slice();
  board[cell] = player;
  const line = winningLines.find(indices => indices.every(index => board[index] === player));
  const finished = line || !board.includes(null);
  return {
    board,
    turn: finished ? null : 1 - player,
    winner: line ? player : null,
    winningLine: line?.slice() ?? null,
  };
}

const hangmanLimit = 6;
const letterPattern = /^[A-Z]$/;

function guessLetter(value) {
  if (typeof value !== 'string' || value.length > 8) return null;
  const letter = value.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
  return letterPattern.test(letter) ? letter : null;
}

function normalizeWord(value) {
  if (typeof value !== 'string' || value.length > 128) return null;
  const phrase = value.trim().normalize('NFC').replaceAll('’', "'").replace(/ +/g, ' ');
  const characters = Array.from(phrase);
  if (characters.length > 32) return null;
  const letters = characters.map(char => /[ '-]/.test(char) ? char : guessLetter(char));
  if (letters.includes(null) || !/^[A-Z]+(?:[ '-][A-Z]+)*$/.test(letters.join(''))) return null;
  const letterCount = letters.filter(char => letterPattern.test(char)).length;
  return letterCount >= 3 && letterCount <= 24 ? phrase.toUpperCase() : null;
}

export function createHangman(word) {
  const phrase = normalizeWord(word);
  if (!phrase) return null;
  return { word: phrase, guessed: [], wrong: 0, limit: hangmanLimit, turn: 1, winner: null };
}

export function playHangman(state, player, move) {
  const letter = guessLetter(move?.letter);
  if (player !== 1 || state?.turn !== player || !letter || state.guessed.includes(letter)) return null;

  const guessed = [...state.guessed, letter];
  const letters = Array.from(state.word, guessLetter).filter(Boolean);
  const wrong = state.wrong + Number(!letters.includes(letter));
  const solved = letters.every(candidate => guessed.includes(candidate));
  const winner = solved ? 1 : wrong >= state.limit ? 0 : null;
  return { ...state, guessed, wrong, turn: winner === null ? 1 : null, winner };
}

export function publicHangman(state) {
  if (!state) return null;
  const { word, guessed, wrong, limit, turn, winner } = state;
  const finished = turn === null;
  const pattern = Array.from(word, char => {
    const letter = guessLetter(char);
    return finished || !letter || guessed.includes(letter) ? char : null;
  });
  const snapshot = { pattern, guessed: guessed.slice(), wrong, limit, turn, winner };
  if (finished) snapshot.word = word;
  return snapshot;
}
