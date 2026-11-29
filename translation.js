import { BatchTranslator, TranslatorBacking } from './vendor/bergamot/translator.js';

const options = {
  registryUrl: new URL('./models.json', import.meta.url).href,
  pivotLanguage: 'en',
  workers: 1,
  cacheSize: 128,
  downloadTimeout: 45_000,
};
const translationTimeout = 60_000;
const googleTimeout = 2500;
const googleCooldown = 30_000;

async function translateWithGoogle(text, from, to) {
  const url = new URL('https://translate.googleapis.com/translate_a/single');
  url.search = new URLSearchParams({ client: 'gtx', sl: from, tl: to, dt: 't', q: text });
  const response = await fetch(url, {
    credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(googleTimeout),
  });
  if (!response.ok) throw new Error('Online translation unavailable');
  const [segments] = await response.json();
  const translated = segments.map(([part]) => typeof part === 'string' ? part : '').join('');
  if (!translated.trim()) throw new Error('Online translation returned no text');
  return translated;
}

class RecoverableBacking extends TranslatorBacking {
  async loadModelRegistery() {
    const response = await fetch(this.registryUrl, { credentials: 'omit', signal: this.options.signal });
    if (!response.ok) throw new Error(`Translation models unavailable (${response.status})`);
    const registry = await response.json();
    return Object.entries(registry).map(([pair, files]) => ({ from: pair.slice(0, 2), to: pair.slice(2), files }));
  }

  fetch(url, checksum) {
    this.options.signal.throwIfAborted();
    return super.fetch(url, checksum, { signal: this.options.signal });
  }

  async loadWorker() {
    // Bergamot's default worker leaves its outstanding calls pending on a worker error.
    const { signal, ...workerOptions } = this.options;
    signal.throwIfAborted();
    const worker = new Worker(new URL('./vendor/bergamot/worker/translator-worker.js', import.meta.url));
    const waiting = new Map();
    let serial = 0;

    const call = (name, ...args) => new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const id = ++serial;
      worker.postMessage({ id, name, args });
      waiting.set(id, { resolve, reject });
    });
    worker.addEventListener('message', ({ data: { id, result, error } }) => {
      const request = waiting.get(id);
      if (!request) return;
      waiting.delete(id);
      if (error !== undefined) request.reject(new Error(`Translation worker command failed`));
      else request.resolve(result);
    });
    const onWorkerError = () => this.onerror(new Error('Translation worker stopped'));
    worker.addEventListener('error', onWorkerError);
    worker.addEventListener('messageerror', onWorkerError);
    signal.addEventListener('abort', () => {
      worker.terminate();
      for (const { reject } of waiting.values()) reject(signal.reason);
      waiting.clear();
    }, { once: true });

    await call('initialize', workerOptions);
    return {
      worker,
      exports: {
        hasTranslationModel: (...args) => call('hasTranslationModel', ...args),
        loadTranslationModel: (...args) => call('loadTranslationModel', ...args),
        translate: (...args) => call('translate', ...args),
      },
    };
  }
}

export function createTranslator() {
  let current;
  let skipGoogleUntil = 0;

  function createEngine() {
    const controller = new AbortController();
    const backing = new RecoverableBacking({ ...options, signal: controller.signal });
    const engine = new BatchTranslator(options, backing);
    const session = { engine, signal: controller.signal, stop };
    function stop(error) {
      if (controller.signal.aborted) return;
      if (current === session) current = undefined;
      controller.abort(error);
      engine.remove(() => true);
    }
    engine.onerror = backing.onerror = stop;
    return session;
  }

  return {
    async translate(text, from, to, useGoogle = false) {
      if (useGoogle && Date.now() >= skipGoogleUntil) {
        try {
          return await translateWithGoogle(text, from, to);
        } catch {
          skipGoogleUntil = Date.now() + googleCooldown;
        }
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        const { engine, signal, stop } = current ??= createEngine();
        let onAbort;
        const deadline = setTimeout(() => stop(new Error('Translation timed out')), translationTimeout);
        try {
          const { target } = await new Promise((resolve, reject) => {
            onAbort = () => reject(signal.reason);
            signal.addEventListener('abort', onAbort, { once: true });
            engine.translate({ text, from, to }).then(resolve, reject);
          });
          if (!target?.text?.trim()) throw new Error('Translation returned no text');
          return target.text;
        } catch (error) {
          stop(error);
          if (attempt === 1) throw error;
        } finally {
          clearTimeout(deadline);
          signal.removeEventListener('abort', onAbort);
        }
      }
    },
  };
}
