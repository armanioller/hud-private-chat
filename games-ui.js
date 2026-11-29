import { createGamesSession } from './games-session.js?v=20';
import { createHangman } from './casual-games.js?v=17';

const gameLabels = { checkers: 'gameCheckers', tic: 'gameTic', hangman: 'gameHangman' };
const ruleLabels = { checkers: 'gamesCheckersRules', tic: 'gamesTicRules', hangman: 'gamesHangmanRules' };
const notices = { declined: 'gamesDeclined', left: 'gamesLeft', timeout: 'gamesTimeout', failed: 'gamesFailed' };
const pieceLabels = ['gamesEmptyCell', 'gamesGoldMan', 'gamesGoldKing', 'gamesPurpleMan', 'gamesPurpleKing'];

export function createGamesPanel({ t, avatarLabel, onPending }) {
  const byId = (id) => document.getElementById(id);
  const entry = byId('games-open');
  const dialog = byId('games-dialog');
  const status = byId('games-status');
  const lobby = byId('games-lobby');
  const choices = lobby.querySelectorAll('[data-game]');
  const rules = byId('games-rules');
  const peerSelect = byId('games-peer');
  const wordField = byId('games-word-field');
  const wordInput = byId('games-word');
  const inviteButton = byId('games-invite');
  const offer = byId('games-offer');
  const accept = byId('games-accept');
  const decline = byId('games-decline');
  const cancel = byId('games-cancel');
  const match = byId('games-match');
  const board = byId('games-board');
  const leave = byId('games-leave');
  let state = { peers: [], invitation: null, game: null, notice: '' };
  let attached = false;
  let chosen = 'checkers';
  let selectedSquare;
  let localNotice = '';
  let pending = 0;

  const format = (key, values) => t(key).replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ''));
  const network = createGamesSession({ onChange(next) {
    if (next.game?.gameId !== state.game?.gameId) selectedSquare = undefined;
    state = next;
    const nextPending = Number(next.invitation?.direction === 'incoming');
    if (pending !== nextPending) {
      pending = nextPending;
      entry.dataset.count = pending ? '1' : '';
      onPending(pending);
    }
    render();
  } });

  function renderLobby() {
    const previous = peerSelect.value;
    peerSelect.replaceChildren(...state.peers.map(({ peerId, name }) => new Option(avatarLabel(name), peerId)));
    if (state.peers.some(({ peerId }) => peerId === previous)) peerSelect.value = previous;
    peerSelect.disabled = state.peers.length === 0;
    inviteButton.disabled = peerSelect.disabled;
    for (const choice of choices) choice.setAttribute('aria-pressed', String(choice.dataset.game === chosen));
    rules.textContent = t(ruleLabels[chosen]);
    const isHangman = chosen === 'hangman';
    byId('prize-field').hidden = isHangman;
    byId('game-prize').disabled = isHangman;
    wordField.hidden = !isHangman;
    wordInput.disabled = !isHangman;
    wordInput.required = isHangman;
  }

  function renderCheckers(game) {
    const { state: position, player } = game;
    const legal = position.turn === player && !game.awaiting ? game.legalMoves : [];
    if (position.forced !== null) selectedSquare = position.forced;
    if (!legal.some(({ from }) => from === selectedSquare)) selectedSquare = undefined;
    const squares = [];
    for (let visible = 0; visible < 64; visible++) {
      const index = player === 0 ? visible : 63 - visible;
      const column = index % 8;
      const row = Math.floor(index / 8);
      const piece = position.board[index];
      const source = legal.some(({ from }) => from === index);
      const move = legal.find(({ from, to }) => from === selectedSquare && to === index);
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'checkers-cell';
      cell.dataset.gameCell = String(index);
      cell.classList.toggle('is-dark', (row + column) % 2 === 1);
      cell.classList.toggle('is-source', source);
      cell.classList.toggle('is-selected', selectedSquare === index);
      cell.classList.toggle('is-target', Boolean(move));
      cell.disabled = !source && !move;
      cell.setAttribute('aria-label', `${format('gamesCell', { cell: `${'ABCDEFGH'[column]}${8 - row}` })}, ${t(pieceLabels[piece])}`);
      if (piece) {
        const disk = document.createElement('span');
        disk.className = 'checkers-piece';
        disk.setAttribute('aria-hidden', 'true');
        disk.classList.toggle('is-opponent-color', piece >= 3);
        disk.classList.toggle('is-captured', (position.captured ?? []).includes(index));
        disk.textContent = piece % 2 === 0 ? '♛' : '';
        cell.append(disk);
      }
      cell.addEventListener('click', () => {
        if (move) network.move(move);
        else {
          selectedSquare = index;
          render();
        }
      });
      squares.push(cell);
    }
    board.replaceChildren(...squares);
  }

  function renderTic(game) {
    const { state: position, player } = game;
    board.replaceChildren(...position.board.map((value, cell) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.gameCell = String(cell);
      button.textContent = value === null ? '' : value === 0 ? 'X' : 'O';
      button.setAttribute('aria-label', `${format('gamesCell', { cell: cell + 1 })}, ${button.textContent || t('gamesEmptyCell')}`);
      button.classList.toggle('is-winner', Boolean(position.winningLine?.includes(cell)));
      button.disabled = position.turn !== player || game.awaiting || value !== null;
      button.addEventListener('click', () => network.move({ cell }));
      return button;
    }));
  }

  function renderHangman(game) {
    const { state: position, player } = game;
    const top = document.createElement('div');
    const drawing = document.createElement('div');
    const details = document.createElement('div');
    const pattern = document.createElement('p');
    const attempts = document.createElement('p');
    const keys = document.createElement('div');
    top.className = 'hangman-top';
    drawing.className = 'hangman-drawing';
    drawing.setAttribute('aria-hidden', 'true');
    for (const part of ['head', 'body', 'arm-a', 'arm-b', 'leg-a', 'leg-b'].slice(0, position.wrong)) {
      const segment = document.createElement('span');
      segment.className = part;
      drawing.append(segment);
    }
    pattern.className = 'hangman-pattern';
    pattern.textContent = position.pattern.map((letter) => letter ?? '_').join('');
    pattern.setAttribute('aria-label', position.pattern.map((letter) => letter ?? t('gamesHiddenLetter')).join(' '));
    attempts.className = 'hangman-detail';
    attempts.textContent = format('gamesAttempts', { wrong: position.wrong, limit: position.limit });
    details.append(pattern, attempts);
    const word = position.word ?? game.word;
    if (word) {
      const hint = document.createElement('p');
      hint.className = 'hangman-detail';
      hint.textContent = format(position.word ? 'gamesSolvedWord' : 'gamesChosenWord', { word });
      details.append(hint);
    }
    top.append(drawing, details);
    keys.className = 'hangman-keys';
    for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      const button = document.createElement('button');
      const used = position.guessed.includes(letter);
      button.type = 'button';
      button.dataset.gameCell = letter;
      button.textContent = letter;
      button.classList.toggle('is-used', used);
      button.disabled = position.turn !== player || Boolean(game.awaiting) || used;
      button.addEventListener('click', () => network.move({ letter }));
      keys.append(button);
    }
    board.replaceChildren(top, keys);
  }

  function renderMatch(game) {
    const { state: position, player } = game;
    const name = avatarLabel(game.name);
    const title = format('gamesPlaying', { game: t(gameLabels[game.kind]), name });
    let outcome;
    if (position.turn === null) {
      outcome = position.winner === null ? t('gamesDraw') : position.winner === player ? t('gamesWon') : format('gamesPeerWon', { name });
    } else if (game.awaiting) outcome = t('gamesSending');
    else outcome = position.turn === player ? t('gamesYourTurn') : format('gamesPeerTurn', { name });
    const playing = position.turn !== null;
    const incomingDraw = playing && game.drawBy === 1 - player;
    byId('offer-draw').hidden = !playing || game.drawBy != null;
    byId('accept-draw').hidden = byId('decline-draw').hidden = !incomingDraw;
    if (incomingDraw) outcome += ' ' + t('drawIncoming');
    else if (playing && game.drawBy === player) outcome += ' ' + t('drawWaiting');
    if (!playing && game.resigned != null) outcome += ' ' + t('endedResign');
    if (game.prize) {
      const key = playing ? 'prizeTerms' : position.winner === 1 ? 'prizeDue' : 'noPrize';
      outcome += ' ' + format(key, { amount: game.prize, guest: player === 0 ? game.name : t('guestPlayer') });
    }
    status.textContent = title + ' · ' + outcome;
    const focusCell = board.contains(document.activeElement) ? document.activeElement.dataset.gameCell : undefined;
    board.className = `games-board is-${game.kind}`;
    if (game.kind === 'checkers') renderCheckers(game);
    else if (game.kind === 'tic') renderTic(game);
    else renderHangman(game);
    const buttons = [...board.querySelectorAll('button:not(:disabled)')];
    if (focusCell !== undefined) (buttons.find((button) => button.dataset.gameCell === focusCell) ?? buttons[0] ?? leave).focus({ preventScroll: true });
    leave.textContent = t(position.turn === null ? 'gamesBack' : 'resign');
  }

  function render() {
    entry.disabled = !attached;
    if (!dialog.open) return;
    const { invitation, game, notice } = state;
    lobby.hidden = Boolean(invitation || game);
    offer.hidden = !invitation;
    match.hidden = !game;
    if (invitation) {
      const incoming = invitation.direction === 'incoming';
      status.textContent = invitation.phase === 'accepting' ? t('gamesAccepting')
        : format(incoming ? 'gamesIncoming' : 'gamesWaitingReply', { name: avatarLabel(invitation.name), game: t(gameLabels[invitation.kind]) });
      if (invitation.prize) status.textContent += ' ' + format('prizeTerms', { amount: invitation.prize });
      accept.hidden = decline.hidden = !incoming;
      accept.disabled = decline.disabled = invitation.phase === 'accepting';
      cancel.hidden = incoming;
    } else if (game) renderMatch(game);
    else {
      renderLobby();
      status.textContent = t(localNotice || notices[notice] || (state.peers.length ? '' : 'gamesWaitingPeer'));
    }
  }

  entry.addEventListener('click', () => {
    if (!attached) return;
    localNotice = '';
    dialog.showModal();
    render();
  });
  byId('games-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { if (!entry.disabled) entry.focus(); });
  for (const choice of choices) choice.addEventListener('click', () => {
    chosen = choice.dataset.game;
    if (chosen !== 'hangman') wordInput.value = '';
    localNotice = '';
    render();
  });
  lobby.addEventListener('submit', (event) => {
    event.preventDefault();
    const word = chosen === 'hangman' ? wordInput.value : undefined;
    if (word !== undefined && !createHangman(word)) {
      localNotice = 'gamesInvalidWord';
      render();
      wordInput.focus();
      return;
    }
    localNotice = '';
    if (network.invite(peerSelect.value, chosen, word, chosen === 'hangman' ? 0 : Number(byId('game-prize').value))) {
      wordInput.value = '';
      byId('game-prize').value = '0';
    }
    else {
      localNotice = 'gamesFailed';
      render();
    }
  });
  accept.addEventListener('click', () => network.accept());
  decline.addEventListener('click', () => network.decline());
  cancel.addEventListener('click', () => network.leave());
  byId('offer-draw').addEventListener('click', () => network.decide('offerDraw'));
  byId('accept-draw').addEventListener('click', () => network.decide('acceptDraw'));
  byId('decline-draw').addEventListener('click', () => network.decide('declineDraw'));
  leave.addEventListener('click', () => {
    if (state.game?.state.turn === null) network.leave();
    else network.decide('resign');
  });

  return {
    attach(room, identity) {
      attached = true;
      network.attach(room, identity);
      render();
    },
    detach() {
      attached = false;
      if (dialog.open) dialog.close();
      wordInput.value = '';
      network.detach();
      render();
    },
    get open() { return dialog.open; },
    render,
  };
}
