/**
 * Build + run the C core tests with any available C compiler (gcc/clang/cc).
 * Usage: node core/build_and_test.mjs   (or: npm run test:c)
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const core = dirname(fileURLToPath(import.meta.url));
const build = join(core, 'build');
mkdirSync(build, { recursive: true });

function findCompiler() {
  for (const cc of ['gcc', 'clang', 'cc']) {
    const probe = spawnSync(cc, ['--version'], { stdio: 'ignore' });
    if (probe.status === 0) return cc;
  }
  return null;
}

const cc = findCompiler();
if (!cc) {
  console.log('No C compiler found (tried gcc, clang, cc).');
  console.log('The TypeScript engine (shared/engine.ts) mirrors the C core and is fully tested via `npm test`.');
  process.exit(0);
}

const sources = ['src/prng.c', 'src/checksum.c', 'src/protocol.c', 'src/battle.c'].map((s) => join(core, s));
const exe = process.platform === 'win32' ? '.exe' : '';
let failed = false;

for (const test of ['test_luhn', 'test_battle']) {
  const out = join(build, test + exe);
  console.log(`\n[${cc}] building ${test}...`);
  execFileSync(cc, ['-std=c99', '-Wall', '-Wextra', '-O2', join(core, 'tests', `${test}.c`), ...sources, '-o', out], {
    stdio: 'inherit',
  });
  const run = spawnSync(out, [], { stdio: 'inherit' });
  if (run.status !== 0) failed = true;
}

process.exit(failed ? 1 : 0);
