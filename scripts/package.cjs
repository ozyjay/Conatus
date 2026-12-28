const { mkdir, mkdtemp, readFile, rename, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { createVSIX } = require('@vscode/vsce');
const { name, version } = require('../package.json');
const { verify } = require('./verify.cjs');

async function main() {
  const preRelease = !process.argv.includes('--stable');
  await mkdir('out', { recursive: true });
  const staging = await mkdtemp(join('out', 'package-'));
  try {
    const ignoreFile = join(staging, 'portable.ignore');
    await writeFile(ignoreFile, (await readFile('.vscodeignore', 'utf8')) + '\nnative/**\n');
    const appleSilicon = process.platform === 'darwin' && process.arch === 'arm64';
    const targets = appleSilicon && !process.argv.includes('--portable') ? [undefined, 'darwin-arm64'] : [undefined];
    for (const target of targets) {
      process.env.CONATUS_PORTABLE_PACKAGE = target ? '0' : '1';
      const filename = [name, target, version].filter(Boolean).join('-') + '.vsix';
      const packagePath = join(staging, filename);
      await createVSIX({ packagePath, target, preRelease, ignoreFile: target ? undefined : ignoreFile });
      await verify(packagePath, target, preRelease);
      await rename(packagePath, filename);
      console.log('Verified ' + filename);
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
