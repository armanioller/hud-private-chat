import { checkersMoves, createCheckers, playCheckers } from './checkers-game.js?v=17';
import { createHangman, createTicTacToe, playHangman, playTicTacToe, publicHangman } from './casual-games.js?v=17';

const kinds = new Set(['checkers', 'tic', 'hangman']);
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const letterPattern = /^[A-Z]$/;
const inviteTimeout = 60_000;
const startTimeout = 15_000;
const moveTimeout = 15_000;
const signalLimit = 12 * 1024;

function boundedInteger(value, maximum) {
  return Number.isSafeInteger(value) && value >= 0 && value <= maximum;
}

function playerOrNull(value) {
  return value === null || value === 0 || value === 1;
}

function validName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 63 && name.trim() === name;
}

function normalizedLetter(value) {
  if (typeof value !== 'string' || value.length > 8) return null;
  const letter = value.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
  return letterPattern.test(letter) ? letter : null;
}

function validPatternCell(cell) {
  return cell === null || cell === ' ' || cell === '-' || cell === "'"
    || (typeof cell === 'string' && [...cell].length === 1 && normalizedLetter(cell) !== null);
}

function createMatch(kind, word) {
  if (kind === 'checkers') return createCheckers();
  if (kind === 'tic') return createTicTacToe();
  return createHangman(word);
}

function describeMatch(kind, state) {
  if (kind === 'checkers') {
    const { board, turn, winner, forced, captured } = state;
    return { state: { board, turn, winner, forced, captured }, legalMoves: checkersMoves(state) };
  }
  return { state: kind === 'hangman' ? publicHangman(state) : state, legalMoves: [] };
}

function describeRemoteMatch(kind, incoming, moves) {
  if (!incoming || !playerOrNull(incoming.turn) || !playerOrNull(incoming.winner)
    || (incoming.turn !== null && incoming.winner !== null)) return null;
  const { turn, winner, board } = incoming;
  if (kind === 'tic') {
    const line = incoming.winningLine;
    if (!Array.isArray(board) || board.length !== 9 || !board.every(playerOrNull)
      || (line !== null && (!Array.isArray(line) || line.length !== 3 || !line.every((cell) => boundedInteger(cell, 8))))) return null;
    return { state: { turn, winner, board, winningLine: line }, legalMoves: [] };
  }
  if (kind === 'checkers') {
    const { forced, captured } = incoming;
    if (!Array.isArray(board) || board.length !== 64 || !board.every((cell) => boundedInteger(cell, 4))
      || (forced !== null && !boundedInteger(forced, 63)) || !Array.isArray(captured) || captured.length > 12
      || !captured.every((cell) => boundedInteger(cell, 63)) || !Array.isArray(moves) || moves.length > 320
      || !moves.every((move) => move && boundedInteger(move.from, 63) && boundedInteger(move.to, 63))) return null;
    return { state: { turn, winner, board, forced, captured }, legalMoves: moves.map(({ from, to }) => ({ from, to })) };
  }
  const { pattern, guessed, wrong, limit, word } = incoming;
  if ((turn !== 1 && turn !== null) || limit !== 6 || !boundedInteger(wrong, limit)
    || !Array.isArray(pattern) || pattern.length < 3 || pattern.length > 32
    || !pattern.every(validPatternCell)
    || !Array.isArray(guessed) || guessed.length > 26 || !guessed.every((letter) => typeof letter === 'string' && letterPattern.test(letter))) return null;
  const state = { turn, winner, pattern, guessed, wrong, limit };
  if (turn === null) {
    if (!createHangman(word) || word !== pattern.join('')) return null;
    state.word = word;
  }
  return { state, legalMoves: [] };
}

function readMove(current, player, move) {
  if (!move || current.state.turn !== player) return null;
  if (current.kind === 'tic') {
    const { cell } = move;
    return boundedInteger(cell, 8) && current.state.board[cell] === null ? { cell } : null;
  }
  if (current.kind === 'checkers') {
    const { from, to } = move;
    return current.legalMoves.some((option) => option.from === from && option.to === to) ? { from, to } : null;
  }
  const letter = normalizedLetter(move.letter);
  return letter && !current.state.guessed.includes(letter) ? { letter } : null;
}

function playMove(kind, state, player, move) {
  if (kind === 'checkers') return playCheckers(state, player, move);
  if (kind === 'tic') return playTicTacToe(state, player, move);
  return playHangman(state, player, move);
}

export function createGamesSession({ onChange = () => {} } = {}) {
  let connected;
  let invitation;
  let game;
  let notice = '';

  function notify() {
    const peers = connected ? [...connected.peers].filter(([peerId, name]) => canPlayWith(connected, peerId, name)) : [];
    const offer = invitation ? {
      direction: invitation.direction, phase: invitation.phase, kind: invitation.kind,
      prize: invitation.prize, name: invitation.name, peerId: invitation.peerId,
    } : null;
    const view = game ? {
      kind: game.kind, gameId: game.id, player: game.player, name: game.name, peerId: game.peerId,
      drawBy: game.drawBy, prize: game.prize, resigned: game.resigned, state: game.state, legalMoves: game.legalMoves, awaiting: game.awaiting,
    } : null;
    if (view && game.kind === 'hangman' && game.player === 0) view.word = game.secret.word;
    onChange({ peers: peers.map(([peerId, name]) => ({ peerId, name })), invitation: offer, game: view && structuredClone(view), notice });
  }

  function post(context, peerId, message, onFailure = () => {}) {
    try {
      void context.action.send(message, { target: peerId }).catch(onFailure);
    } catch {
      onFailure();
    }
  }

  function clear(next = '') {
    clearTimeout(invitation?.timer);
    clearTimeout(game?.moveTimer);
    invitation = undefined;
    game = undefined;
    notice = next;
    notify();
  }

  function canPlayWith(context, peerId, name) {
    return typeof peerId === 'string' && Object.hasOwn(context.room.getPeers(), peerId)
      && validName(name) && name.toLowerCase() !== context.name.toLowerCase() && context.isPeer(name);
  }

  function discover(context, peerId) {
    post(context, peerId, { type: 'hello', name: context.name, reply: true });
  }

  function learnPeer(context, peerId, name) {
    if (!canPlayWith(context, peerId, name)) return false;
    if (context.peers.has(peerId)) return context.peers.get(peerId) === name;
    context.peers.set(peerId, name);
    notify();
    return true;
  }

  function expireOffer(offer, timeout) {
    clearTimeout(offer.timer);
    offer.timer = setTimeout(() => {
      if (invitation !== offer) return;
      post(offer.context, offer.peerId, { type: 'leave', id: offer.id });
      clear('timeout');
    }, timeout);
  }

  function sendState(current) {
    post(current.context, current.peerId, {
      type: 'state', drawBy: current.drawBy, resigned: current.resigned, id: current.id, revision: current.revision, state: current.state, legalMoves: current.legalMoves,
    }, () => { if (game === current) clear('failed'); });
  }

  function updateHost(current, player, move) {
    const normalized = readMove(current, player, move);
    const next = normalized && playMove(current.kind, current.secret, player, normalized);
    if (!next) return false;
    current.secret = next;
    Object.assign(current, describeMatch(current.kind, next));
    current.revision++;
    notify();
    sendState(current);
    return true;
  }

  function adjudicate(current, player, action) {
    if (current.state.turn === null) return;
    let winner;
    if (action === 'resign') {
      current.resigned = player;
      winner = 1 - player;
    } else if (action === 'offerDraw' && current.drawBy == null) {
      current.drawBy = player;
    } else if (current.drawBy === 1 - player && action === 'acceptDraw') {
      winner = null;
    } else if (current.drawBy === 1 - player && action === 'declineDraw') {
      current.drawBy = null;
    } else return;
    if (winner !== undefined) {
      current.drawBy = null;
      current.secret = { ...current.secret, winner, turn: null };
      Object.assign(current, describeMatch(current.kind, current.secret));
    }
    current.revision++;
    notify();
    sendState(current);
  }

  function decide(action) {
    if (!game || game.state.turn === null || !canPlayWith(game.context, game.peerId, game.name)) return;
    if (game.player === 0) adjudicate(game, 0, action);
    else post(game.context, game.peerId, { type: 'decision', id: game.id, action, revision: game.revision });
  }

  function validPrize(kind, amount) {
    return Number.isSafeInteger(amount) && amount >= 0 && amount <= 999999 && (kind !== 'hangman' || amount === 0);
  }

  function receiveOffer(context, peerId, message) {
    if (!validPrize(message.kind, message.prize ?? 0) || !kinds.has(message.kind) || !learnPeer(context, peerId, message.name)) return;
    const offerKey = `${peerId}/${message.id}`;
    if (context.offers.has(offerKey)) return;
    context.offers.add(offerKey);
    if (context.offers.size > 64) context.offers.delete(context.offers.values().next().value);
    if (invitation || game) {
      post(context, peerId, { type: 'decline', id: message.id });
      return;
    }
    invitation = {
      context, peerId, id: message.id, name: message.name, kind: message.kind, prize: message.prize ?? 0, direction: 'incoming', phase: 'pending',
    };
    notice = '';
    expireOffer(invitation, inviteTimeout);
    notify();
  }

  function receiveState(message) {
    if (!Number.isSafeInteger(message.revision) || message.revision < 0) return;
    if (game && (game.player !== 1 || message.revision < game.revision)) return;
    if (!game && invitation?.phase !== 'accepting') return;
    const current = game ?? invitation;
    const snapshot = describeRemoteMatch(current.kind, message.state, message.legalMoves);
    if (!snapshot) return;
    clearTimeout(game?.moveTimer);
    if (game && message.revision === game.revision) {
      game.awaiting = false;
    } else {
      if (invitation) clearTimeout(invitation.timer);
      invitation = undefined;
      game = {
        context: current.context, id: current.id, kind: current.kind, name: current.name, peerId: current.peerId,
        prize: current.prize, drawBy: playerOrNull(message.drawBy) ? message.drawBy : null, resigned: playerOrNull(message.resigned) ? message.resigned : null,
        player: 1, revision: message.revision, awaiting: false, ...snapshot,
      };
    }
    notice = '';
    notify();
  }

  function receive(context, message, peerId) {
    if (connected !== context || !message || typeof message !== 'object') return;
    if (message.type === 'hello') {
      if (learnPeer(context, peerId, message.name) && message.reply === true) {
        post(context, peerId, { type: 'hello', name: context.name, reply: false });
      }
      return;
    }
    if (typeof message.id !== 'string' || !idPattern.test(message.id)) return;
    if (message.type === 'offer') {
      receiveOffer(context, peerId, message);
      return;
    }
    const current = invitation ?? game;
    if (!current || current.peerId !== peerId || current.id !== message.id || !canPlayWith(context, peerId, current.name)) return;
    switch (message.type) {
      case 'decline':
        if (invitation?.direction === 'outgoing') clear('declined');
        break;
      case 'leave':
        clear('left');
        break;
      case 'accept': {
        if (invitation?.direction !== 'outgoing') return;
        clearTimeout(invitation.timer);
        invitation = undefined;
        const started = {
          context, peerId, id: current.id, name: current.name, kind: current.kind, player: 0, revision: 0,
          awaiting: false, prize: current.prize, drawBy: null, resigned: null, secret: current.initial, ...describeMatch(current.kind, current.initial),
        };
        game = started;
        notify();
        if (game === started) sendState(started);
        break;
      }
      case 'state':
        receiveState(message);
        break;
      case 'decision':
        if (game?.player === 0 && message.revision === game.revision) adjudicate(game, 1, message.action);
        else if (game?.player === 0) sendState(game);
        break;
      case 'move':
        if (game?.player === 0 && (message.revision !== game.revision || !updateHost(game, 1, message.move))) sendState(game);
        break;
    }
  }

  function detach() {
    const current = invitation ?? game;
    if (current && game?.state.turn !== null) post(current.context, current.peerId, { type: 'leave', id: current.id });
    connected?.unsubscribe.forEach((stop) => stop());
    connected = undefined;
    clear();
  }

  function attach(room, { name, isPeer }) {
    detach();
    if (!validName(name) || typeof isPeer !== 'function') return;
    const action = room.makeAction('hud-games-v2');
    const context = { room, action, name, isPeer, peers: new Map(), offers: new Set(), unsubscribe: [] };
    connected = context;
    context.unsubscribe.push(
      action.onReceive(({ byteLength }) => connected === context && byteLength <= signalLimit),
      action.onMessage((value, { peerId }) => receive(context, value, peerId)),
      room.onPeerJoin(({ peerId }) => { if (connected === context) discover(context, peerId); }),
      room.onPeerLeave(({ peerId }) => {
        if (connected !== context) return;
        context.peers.delete(peerId);
        if ((invitation ?? game)?.peerId === peerId && game?.state.turn !== null) clear('left');
        else notify();
      }),
    );
    for (const peerId of Object.keys(room.getPeers())) discover(context, peerId);
  }

  function invite(peerId, kind, word, prize = 0) {
    const context = connected;
    const name = context?.peers.get(peerId);
    if (!context || invitation || game || !validPrize(kind, prize) || !kinds.has(kind) || !canPlayWith(context, peerId, name)) return false;
    const initial = createMatch(kind, word);
    if (!initial) return false;
    const offer = { context, peerId, id: crypto.randomUUID(), name, kind, prize, initial, direction: 'outgoing', phase: 'pending' };
    invitation = offer;
    notice = '';
    expireOffer(offer, inviteTimeout);
    notify();
    post(context, peerId, { type: 'offer', id: offer.id, name: context.name, kind, prize }, () => {
      if (invitation === offer) clear('failed');
    });
    return true;
  }

  function accept() {
    const offer = invitation;
    if (offer?.direction !== 'incoming' || offer.phase !== 'pending') return false;
    if (!canPlayWith(offer.context, offer.peerId, offer.name)) {
      clear('left');
      return false;
    }
    offer.phase = 'accepting';
    expireOffer(offer, startTimeout);
    notify();
    post(offer.context, offer.peerId, { type: 'accept', id: offer.id }, () => {
      if (invitation === offer) clear('failed');
    });
    return true;
  }

  function decline() {
    const offer = invitation;
    if (offer?.direction !== 'incoming' || offer.phase !== 'pending') return false;
    post(offer.context, offer.peerId, { type: 'decline', id: offer.id });
    clear();
    return true;
  }

  function move(value) {
    const current = game;
    if (!current || current.awaiting) return false;
    if (!canPlayWith(current.context, current.peerId, current.name)) {
      clear('left');
      return false;
    }
    if (current.player === 0) return updateHost(current, 0, value);
    const normalized = readMove(current, 1, value);
    if (!normalized) return false;
    current.awaiting = true;
    current.moveTimer = setTimeout(() => {
      if (game !== current) return;
      current.awaiting = false;
      notice = 'failed';
      notify();
    }, moveTimeout);
    notify();
    post(current.context, current.peerId, { type: 'move', id: current.id, revision: current.revision, move: normalized }, () => {
      if (game === current) clear('failed');
    });
    return true;
  }

  function leave() {
    const current = invitation ?? game;
    if (!current) return false;
    if (game?.state.turn !== null) post(current.context, current.peerId, { type: 'leave', id: current.id });
    clear();
    return true;
  }

  return { attach, detach, invite, accept, decline, move, leave, decide };
}
