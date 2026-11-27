import { BatchTranslator } from './vendor/bergamot/translator.js';

export function createTranslator() {
  const engine = new BatchTranslator({
    registryUrl: new URL('./models.json', import.meta.url).href,
    pivotLanguage: 'en',
    workers: 1,
    cacheSize: 128,
    downloadTimeout: 120000,
  });

  return {
    async translate(text, from, to) {
      const { target } = await engine.translate({ text, from, to });
      if (!target?.text?.trim()) throw new Error('Translation returned no text');
      return target.text;
    },
  };
}
