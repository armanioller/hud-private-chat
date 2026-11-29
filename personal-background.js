const maxPhotoSize = 15 * 1024 ** 2;
const maxBackgroundEdge = 1024;

function backgroundStore(mode, action) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('chat-hud-preferences', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('appearance');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const transaction = db.transaction('appearance', mode);
        const request = action(transaction.objectStore('appearance'));
        transaction.oncomplete = () => { db.close(); resolve(request.result); };
        transaction.onabort = () => { db.close(); reject(transaction.error); };
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  });
}

async function preparePhoto(file, validateImage) {
  if (!file.size || file.size > maxPhotoSize || !await validateImage(file)) {
    throw new Error('Unsupported background image');
  }
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxBackgroundEdge / Math.max(image.width, image.height));
    const preview = document.createElement('canvas');
    preview.width = Math.max(1, Math.round(scale * image.width));
    preview.height = Math.max(1, Math.round(scale * image.height));
    preview.getContext('2d').drawImage(image, 0, 0, preview.width, preview.height);
    return await new Promise((resolve, reject) => {
      preview.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not prepare image')), 'image/webp', .89);
    });
  } finally {
    image.close();
  }
}

export function createPersonalBackground({ t, validateImage }) {
  const controls = document.querySelector('#settings-dialog');
  const target = document.querySelector('.hud');
  const form = controls.querySelector('#personal-background-form');
  const link = form.querySelector('#personal-background-url');
  const apply = form.querySelector('#personal-background-apply');
  const pick = controls.querySelector('#personal-background-pick');
  const reset = controls.querySelector('#personal-background-reset');
  const input = controls.querySelector('#personal-background-file');
  const notice = controls.querySelector('#personal-background-status');
  let objectUrl;
  let selected;
  let busy = false;
  let user = '';
  let revision = 0;
  let status;

  function render() {
    link.disabled = apply.disabled = pick.disabled = busy;
    reset.disabled = busy || !selected;
    notice.textContent = status ? t(status) : '';
  }

  function show(next) {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = next instanceof Blob ? URL.createObjectURL(next) : undefined;
    const url = objectUrl ?? next;
    selected = next;
    if (url) {
      target.style.setProperty('--personal-background', `url(${JSON.stringify(url)})`);
      target.style.setProperty('--personal-background-opacity', '1');
    } else {
      target.style.removeProperty('--personal-background');
      target.style.removeProperty('--personal-background-opacity');
    }
    link.value = typeof next === 'string' ? next : '';
  }

  async function change(getBackground) {
    if (busy || !user) return;
    const generation = ++revision;
    const key = user;
    busy = true;
    status = undefined;
    render();
    try {
      const next = await getBackground();
      if (generation !== revision) return;
      show(next);
      try {
        await backgroundStore('readwrite', (store) => next ? store.put(next, key) : store.delete(key));
        if (generation !== revision) return;
        status = next ? 'backgroundApplied' : 'backgroundRestored';
      } catch {
        status = 'backgroundSessionOnly';
      }
    } catch {
      status = 'backgroundInvalid';
    } finally {
      if (generation === revision) { busy = false; render(); }
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void change(() => {
      const url = new URL(link.value.trim());
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid image link');
      return url.href;
    });
  });
  pick.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const file = input.files[0];
    input.value = '';
    if (file) void change(() => preparePhoto(file, validateImage));
  });
  reset.addEventListener('click', () => { void change(() => undefined); });
  function bind(name) {
    if (user === name) return;
    user = name;
    const generation = ++revision;
    busy = false;
    status = undefined;
    show(undefined);
    render();
    if (name) void backgroundStore('readonly', store => store.get(name)).then(saved => {
      if (revision === generation && (saved instanceof Blob || typeof saved === 'string')) show(saved);
      render();
    }).catch(render);
  }
  render();
  return { render, bind };
}
