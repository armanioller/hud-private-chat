import { createWhiteboardSession } from './whiteboard-session.js?v=20';

const framePointLimit = 31;
const clamp = (value) => Math.round(Math.min(1, Math.max(0, value)) * 10000) / 10000;

export function createWhiteboardPanel({ t }) {
  const byId = (id) => document.getElementById(id);
  const entry = byId('whiteboard-open');
  const dialog = byId('whiteboard-dialog');
  const canvas = byId('whiteboard-canvas');
  const pen = byId('whiteboard-pen');
  const eraser = byId('whiteboard-eraser');
  const color = byId('whiteboard-color');
  const width = byId('whiteboard-width');
  const undo = byId('whiteboard-undo');
  const context = canvas.getContext('2d');
  let attached = false;
  let tool = 'pen';
  let strokes = [];
  let canUndo = false;
  let gesture;
  let drawFrame;
  let paintFrame;

  const network = createWhiteboardSession({ onEnd() {
    endGesture(false);
    minimized(false);
    if (dialog.open) dialog.close();
    context?.clearRect(0, 0, canvas.width, canvas.height);
  }, onChange(next) {
    strokes = next.strokes;
    canUndo = next.canUndo;
    render();
    schedulePaint();
  } });

  function paint() {
    paintFrame = undefined;
    if (!dialog.open || !context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.save();
    context.lineCap = 'round';
    context.lineJoin = 'round';
    for (const stroke of strokes) {
      const { points } = stroke;
      const [first] = points;
      if (!first) continue;
      context.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over';
      context.strokeStyle = context.fillStyle = stroke.color;
      context.lineWidth = stroke.width * canvas.width;
      context.beginPath();
      if (points.length === 1) {
        context.arc(first[0] * canvas.width, first[1] * canvas.height, context.lineWidth / 2, 0, 2 * Math.PI);
        context.fill();
      } else {
        context.moveTo(first[0] * canvas.width, first[1] * canvas.height);
        for (let index = 1; index < points.length; index++) {
          const [x, y] = points[index];
          context.lineTo(x * canvas.width, y * canvas.height);
        }
        context.stroke();
      }
    }
    context.restore();
  }

  function schedulePaint() {
    if (dialog.open && paintFrame === undefined) paintFrame = requestAnimationFrame(paint);
  }

  function addPoint(event) {
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const x = clamp((event.clientX - bounds.left) / bounds.width);
    const y = clamp((event.clientY - bounds.top) / bounds.height);
    if (gesture.last?.[0] === x && gesture.last?.[1] === y) return;
    gesture.last = [x, y];
    if (gesture.points.length === framePointLimit) gesture.points.pop();
    gesture.points.push(gesture.last);
  }

  function flush() {
    if (drawFrame !== undefined) cancelAnimationFrame(drawFrame);
    drawFrame = undefined;
    if (!gesture?.points.length) return;
    const { id, style, points, sent } = gesture;
    gesture.points = [];
    let nextId = network.draw({ ...style, id, points });
    // Start a new stroke at the last point when the current stroke reaches its network limit.
    if (!nextId && id && sent) nextId = network.draw({ ...style, points: [sent, ...points] });
    if (!nextId) return;
    gesture.id = nextId;
    gesture.sent = points.at(-1);
  }

  function endGesture(send = true) {
    if (!gesture) return;
    if (send) flush();
    if (drawFrame !== undefined) cancelAnimationFrame(drawFrame);
    drawFrame = undefined;
    const { pointerId } = gesture;
    gesture = undefined;
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
  }

  function render() {
    entry.disabled = !attached || !context;
    undo.disabled = !canUndo;
  }

  function minimized(value) {
    entry.dataset.text = value ? 'resumeBoard' : 'whiteboardTitle';
    entry.textContent = t(entry.dataset.text);
  }
  entry.addEventListener('click', () => {
    if (!attached || !context || dialog.open) return;
    minimized(false);
    byId('board-minimize').title = t('minBoard');
    byId('whiteboard-close').title = t('endBoard');
    dialog.showModal();
    schedulePaint();
  });
  byId('board-minimize').addEventListener('click', () => {
    dialog.close();
    minimized(true);
    document.getElementById('message').focus();
  });
  byId('whiteboard-close').addEventListener('click', () => network.closeBoard());
  dialog.addEventListener('close', () => endGesture());
  function selectTool(value) {
    tool = value;
    pen.setAttribute('aria-pressed', String(tool === 'pen'));
    eraser.setAttribute('aria-pressed', String(tool === 'eraser'));
  }
  pen.addEventListener('click', () => selectTool('pen'));
  color.addEventListener('input', () => selectTool('pen'));
  eraser.addEventListener('click', () => selectTool('eraser'));
  undo.addEventListener('click', () => network.undo());

  canvas.addEventListener('pointerdown', (event) => {
    if (!attached || gesture || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    gesture = {
      pointerId: event.pointerId,
      style: { tool, color: color.value, width: Number(width.value) / canvas.width },
      points: [],
    };
    addPoint(event);
    flush();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (gesture?.pointerId !== event.pointerId) return;
    addPoint(event);
    if (gesture.points.length && drawFrame === undefined) drawFrame = requestAnimationFrame(flush);
  });
  canvas.addEventListener('pointerup', (event) => {
    if (gesture?.pointerId !== event.pointerId) return;
    addPoint(event);
    endGesture();
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, (event) => {
      if (gesture?.pointerId === event.pointerId) endGesture();
    });
  }

  return {
    get open() { return dialog.open; },
    attach(room, identity) {
      attached = true;
      network.attach(room, identity);
      render();
    },
    detach() {
      attached = false;
      minimized(false);
      endGesture(false);
      if (dialog.open) dialog.close();
      network.detach();
      render();
    },
  };
}
