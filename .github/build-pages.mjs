import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root, 'dist');
const vendor = join(dist, 'vendor');
const packages = join(root, '.github', 'node_modules');
const bergamot = join(packages, '@browsermt', 'bergamot-translator');
const curl = process.platform === 'win32' ? 'curl.exe' : 'curl';
const download = promisify(execFile);
const registryUrl = 'https://firefox.settings.services.mozilla.com/v1/buckets/main/collections/translations-models/records';
const modelCdn = 'https://firefox-settings-attachments.cdn.mozilla.net/';

await mkdir(join(vendor, 'models'), { recursive: true });
await mkdir(join(vendor, 'bergamot', 'worker'), { recursive: true });

const siteFiles = [
  '.nojekyll', 'index.html', 'style.css', 'app.js', 'copy.js', 'translation.js', 'models.json',
  'hud.lsl', 'hud.drag.lsl', 'hud-bar.png', 'hud-cover.png', 'access.js', 'direct.js',
  'theme.js', 'firebase-config.js', 'hud-alert.js', 'personal-background.js', 'shared-media.js', 'room-chats.js', 'youtube-links.js',
  'games-ui.js', 'games-session.js', 'checkers-game.js', 'casual-games.js',
  'whiteboard-ui.js', 'whiteboard-session.js',
];
const notices = ['vendor/bergamot/LICENSE.txt', 'vendor/bergamot/worker/README.md', 'vendor/models/README.md'];
await Promise.all([
  ...[...siteFiles, ...notices].map((file) => cp(join(root, file), join(dist, file))),
  cp(join(root, 'admin'), join(dist, 'admin'), { recursive: true }),
  cp(join(bergamot, 'translator.js'), join(vendor, 'bergamot', 'translator.js')),
  cp(join(bergamot, 'worker'), join(vendor, 'bergamot', 'worker'), { recursive: true }),
  cp(join(packages, '@trystero-p2p', 'nostr', 'LICENSE'), join(vendor, 'TRYSTERO-LICENSE.txt')),
  cp(join(packages, '@noble', 'secp256k1', 'LICENSE'), join(vendor, 'NOBLE-SECP256K1-LICENSE.txt')),
  build({
    stdin: { contents: 'export { joinRoom } from "@trystero-p2p/nostr";', resolveDir: join(root, '.github') },
    bundle: true,
    minify: true,
    format: 'esm',
    target: 'es2022',
    outfile: join(vendor, 'rtc.js'),
  }),
  build({
    entryPoints: [join(root, 'firebase-entry.mjs')],
    nodePaths: [packages],
    bundle: true,
    minify: true,
    format: 'esm',
    target: 'es2022',
    outfile: join(vendor, 'firebase.js'),
  }),
]);

const registry = JSON.parse(await readFile(join(root, 'models.json'), 'utf8'));
const { stdout } = await download(curl, ['-fsSL', '--retry', '2', '--max-time', '90', registryUrl]);
const { data } = JSON.parse(stdout);
const attachments = new Map(data.map(({ attachment }) => [attachment.hash, attachment.location]));
await Promise.all(Object.values(registry).map(async (files) => {
  for (const { name, expectedSha256Hash } of Object.values(files)) {
    const location = attachments.get(expectedSha256Hash);
    if (!location) throw new Error(`Mozilla model missing for ${name}`);
    const output = join(dist, name);
    await download(curl, ['-fsSL', '--retry', '2', '--max-time', '120', '-o', output, new URL(location, modelCdn).href]);
    const bytes = await readFile(output);
    const hash = createHash('sha256').update(bytes).digest('hex');
    if (hash !== expectedSha256Hash) throw new Error(`Invalid checksum for ${name}`);
    console.log(`Verificado: ${name}`);
  }
}));
