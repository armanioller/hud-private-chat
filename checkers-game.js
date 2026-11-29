const size = 8;
const squareCount = size * size;
const quietKingMoveLimit = 30;
const diagonals = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

function isKing(piece) {
  return piece === 2 || piece === 4;
}

function playerOf(piece) {
  if (piece === 1 || piece === 2) return 0;
  if (piece === 3 || piece === 4) return 1;
  return -1;
}

function squareAt(row, column) {
  return row >= 0 && row < size && column >= 0 && column < size ? row * size + column : -1;
}

function isDark(square) {
  return (Math.floor(square / size) + square % size) % 2 === 1;
}

function isSquare(value) {
  return Number.isInteger(value) && value >= 0 && value < squareCount;
}

function positionKey(board, turn) {
  return `${turn}${board.filter((_, square) => isDark(square)).join('')}`;
}

export function createCheckers() {
  const board = Array.from({ length: squareCount }, (_, square) => {
    if (!isDark(square)) return 0;
    if (square < 3 * size) return 3;
    if (square >= 5 * size) return 1;
    return 0;
  });
  return {
    board, turn: 0, winner: null, forced: null, captured: [],
    quietKingMoves: 0, positionHistory: [positionKey(board, 0)],
  };
}

function canPlay(state) {
  if (!state || ![0, 1].includes(state.turn) || !Array.isArray(state.board) || state.board.length !== squareCount) return false;
  if (state.captured != null && !Array.isArray(state.captured)) return false;
  const counts = [0, 0];
  for (let square = 0; square < squareCount; square++) {
    const piece = state.board[square];
    if (piece === 0) continue;
    const player = playerOf(piece);
    if (player === -1 || !isDark(square) || ++counts[player] > 12) return false;
  }
  if (state.forced == null) return !state.captured?.length;
  return isSquare(state.forced) && playerOf(state.board[state.forced]) === state.turn
    && Array.isArray(state.captured) && state.captured.length > 0 && state.captured.length <= 12
    && new Set(state.captured).size === state.captured.length
    && state.captured.every((square) => isSquare(square) && playerOf(state.board[square]) === 1 - state.turn);
}

function capturesFrom(board, from, captured) {
  const result = [];
  const piece = board[from];
  const player = playerOf(piece);
  const row = Math.floor(from / size);
  const column = from % size;
  for (const [dy, dx] of diagonals) {
    let step = 1;
    let over = squareAt(row + dy, column + dx);
    if (isKing(piece)) {
      while (over !== -1 && board[over] === 0) {
        step++;
        over = squareAt(row + dy * step, column + dx * step);
      }
    }
    if (over === -1 || playerOf(board[over]) !== 1 - player || captured.has(over)) continue;
    let to = squareAt(row + dy * ++step, column + dx * step);
    while (to !== -1 && board[to] === 0) {
      result.push({ from, to, over });
      if (!isKing(piece)) break;
      to = squareAt(row + dy * ++step, column + dx * step);
    }
  }
  return result;
}

function simpleMovesFrom(board, from) {
  const result = [];
  const piece = board[from];
  const forward = playerOf(piece) === 0 ? -1 : 1;
  const row = Math.floor(from / size);
  const column = from % size;
  for (const [dy, dx] of diagonals) {
    if (!isKing(piece) && dy !== forward) continue;
    for (let step = 1; step < size; step++) {
      const to = squareAt(row + dy * step, column + dx * step);
      if (to === -1 || board[to] !== 0) break;
      result.push({ from, to });
      if (!isKing(piece)) break;
    }
  }
  return result;
}

function captureLength(board, { from, to, over }, captured, paths) {
  const piece = board[from];
  board[from] = 0;
  board[to] = piece;
  captured.add(over);

  // Captured pieces stay as blockers until the whole turn ends.
  const key = `${to}:${[...captured].sort((a, b) => a - b).join(',')}`;
  let remaining = paths.get(key);
  if (remaining === undefined) {
    remaining = 0;
    for (const next of capturesFrom(board, to, captured)) {
      remaining = Math.max(remaining, captureLength(board, next, captured, paths));
    }
    paths.set(key, remaining);
  }

  captured.delete(over);
  board[to] = 0;
  board[from] = piece;
  return 1 + remaining;
}

function legalMoves(state) {
  if (!canPlay(state)) return [];
  const board = state.board.slice();
  const captured = new Set(state.captured ?? []);
  const pieces = state.forced == null
    ? board.flatMap((piece, index) => playerOf(piece) === state.turn ? [index] : [])
    : [state.forced];
  let bestLength = 0;
  let best = [];
  for (const from of pieces) {
    const paths = new Map();
    for (const move of capturesFrom(board, from, captured)) {
      const length = captureLength(board, move, captured, paths);
      if (length > bestLength) {
        best = [];
        bestLength = length;
      }
      if (length === bestLength) best.push(move);
    }
  }
  if (best.length || state.forced != null) return best;
  return pieces.flatMap((from) => simpleMovesFrom(board, from));
}

export function checkersMoves(state) {
  return legalMoves(state).map(({ from, to }) => ({ from, to }));
}

export function playCheckers(state, player, move) {
  if (!state || ![0, 1].includes(player) || state.turn !== player || !isSquare(move?.from) || !isSquare(move?.to)) return null;
  const choice = legalMoves(state).find(({ from, to }) => from === move.from && to === move.to);
  if (!choice) return null;
  const { from, to, over } = choice;
  const board = state.board.slice();
  const piece = board[from];
  board[from] = 0;
  board[to] = piece;
  if (over !== undefined) {
    const captured = [...(state.captured ?? []), over];
    if (capturesFrom(board, to, new Set(captured)).length) return { ...state, board, forced: to, captured };
    for (const square of captured) board[square] = 0;
  }

  const promotionRow = player === 0 ? 0 : size - 1;
  if (!isKing(piece) && Math.floor(to / size) === promotionRow) board[to] = piece + 1;
  const turn = 1 - player;
  const progress = over !== undefined || !isKing(piece);
  const previousQuietMoves = Number.isSafeInteger(state.quietKingMoves) && state.quietKingMoves > 0 ? state.quietKingMoves : 0;
  const quietKingMoves = progress ? 0 : previousQuietMoves + 1;
  const key = positionKey(board, turn);
  const history = Array.isArray(state.positionHistory) ? state.positionHistory.slice(-quietKingMoveLimit) : [];
  const positionHistory = progress ? [key] : [...history, key];
  const next = { board, turn, winner: null, forced: null, captured: [], quietKingMoves, positionHistory };
  const noMoves = !board.some((piece, from) => playerOf(piece) === turn
    && (simpleMovesFrom(board, from).length || capturesFrom(board, from, new Set()).length));
  if (noMoves) return { ...next, turn: null, winner: player };
  const repeated = positionHistory.filter((position) => position === key).length >= 3;
  if (quietKingMoves >= quietKingMoveLimit || repeated) return { ...next, turn: null };
  return next;
}
