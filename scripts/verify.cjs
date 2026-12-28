const { stat } = require('node:fs/promises');
const { buffer } = require('node:stream/consumers');
const { openPromise } = require('yauzl');

async function verify(file, target, preRelease = true) {
  if ((await stat(file)).size > 5 * 1024 * 1024) throw Error('Slim VSIX exceeds 5 MiB.');
  const manifestPath = 'extension.vsixmanifest';
  const helperPath = 'extension/native/apple-assessment';
  const required = new Set([
    manifestPath, 'extension/package.json', 'extension/dist/extension.cjs',
    'extension/media/index.html', 'extension/media/style.css', 'extension/media/generated/view.js',
    'extension/media/generated/chunk.js', 'extension/media/generated/diagram.js',
    'extension/notices/Codex-LICENSE', 'extension/notices/Codex-NOTICE',
  ]);
  if (target === 'darwin-arm64') required.add(helperPath);

  const zip = await openPromise(file);
  try {
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      if (/^extension\/(protocol|scripts|src|test|runtime)\//.test(name)) {
        throw Error('Unexpected development sources or bundled runtime: ' + name);
      }
      if (/^extension\/(media\/.+\.mjs$|node_modules\/markdown-it\/dist\/)/.test(name)) {
        throw Error('Duplicate webview sources: ' + name);
      }
      if (name.startsWith('extension/native/') && (target !== 'darwin-arm64' || name !== helperPath)) {
        throw Error('Unexpected native file: ' + name);
      }
      required.delete(name);
      if (name === manifestPath) {
        const manifest = (await buffer(await zip.openReadStreamPromise(entry))).toString('utf8');
        const identity = manifest.match(/<Identity\b[^>]*\/>/)?.[0];
        if (!identity || identity.match(/\bTargetPlatform="([^"]+)"/)?.[1] !== target) {
          throw Error('Incorrect VSIX target for ' + file);
        }
        const markedPreRelease = manifest.includes('Id="Microsoft.VisualStudio.Code.PreRelease" Value="true"');
        if (markedPreRelease !== preRelease) {
          throw Error('Expected a ' + (preRelease ? 'pre-release' : 'stable') + ' VSIX.');
        }
      }
      if (name === helperPath) {
        const helper = await buffer(await zip.openReadStreamPromise(entry));
        const executable = ((entry.externalFileAttributes >>> 16) & 0o111) !== 0;
        const arm64MachO = helper.length >= 8 && helper.readUInt32LE(0) === 0xfeedfacf &&
          helper.readUInt32LE(4) === 0x0100000c;
        if (!executable || !arm64MachO) throw Error('Apple helper must be an executable ARM64 Mach-O.');
      }
    }
    if (required.size) throw Error('Missing VSIX files: ' + [...required].join(', '));
  } finally {
    zip.close();
  }
}

module.exports = { verify };
