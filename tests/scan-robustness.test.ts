import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from '../src/config.js';
import { runScan } from '../src/core/scanner.js';
import { computeScore } from '../src/core/scorer.js';

const ROOT = resolve(fileURLToPath(import.meta.url), '../../..');
const BIN = join(ROOT, 'bin', 'unshit.js');

function withDir<T>(fn: (dir: string) => T | Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'unshit-robust-'));
  return Promise.resolve(fn(dir)).finally(() => rmSync(dir, { recursive: true, force: true }));
}

test('one deeply nested file is reported as not analyzed and the rest is still scanned', () => withDir(async (dir) => {
  writeFileSync(join(dir, 'deep.ts'), `export const x = ${'['.repeat(5000)}${']'.repeat(5000)};\n`, 'utf8');
  writeFileSync(join(dir, 'ok.ts'), 'export const y: any = 1;\n', 'utf8');
  const scan = await runScan(dir, DEFAULT_CONFIG, [], { noCache: true });
  assert.deepEqual(scan.notAnalyzed.map((p) => p.source), ['deep.ts']);
  assert.deepEqual(scan.failures, []);
  assert.ok(scan.findings.some((f) => f.file === 'ok.ts'), 'other files still produce findings');
}));

test('a failing plugin marks the result incomplete: no grade and a non-zero exit', () => withDir((dir) => {
  writeFileSync(join(dir, 'a.go'), 'package main\n', 'utf8');
  writeFileSync(join(dir, 'unshit.config.json'), JSON.stringify({
    include: ['.go'],
    plugins: [{ name: 'golint', command: 'definitely-not-installed', extensions: ['.go'] }],
  }), 'utf8');
  const run = spawnSync(process.execPath, [BIN, 'scan', dir, '--allow-plugins', '--no-cache'], { encoding: 'utf8' });
  assert.equal(run.status, 3);
  assert.match(run.stdout, /INCOMPLETE, not graded/);
  assert.doesNotMatch(run.stdout, /Grade A/);
  assert.match(run.stderr, /plugin:golint failed/);
}));

test('computeScore carries the incomplete flag only when asked', () => {
  assert.equal(computeScore([], []).incomplete, undefined);
  assert.equal(computeScore([], [], { incomplete: true }).incomplete, true);
});

test('a block shared by hundreds of files does not overflow the stack or go quadratic', () => withDir(async (dir) => {
  const n = 400;
  mkdirSync(join(dir, 'src'), { recursive: true });
  for (let i = 0; i < n; i++) {
    const body: string[] = [];
    for (let k = 0; k < 5; k++) {
      body.push(
        `export function f${i}_${k}(x: number, y: string) {`,
        `  const v = x * ${i * 7 + k + 2} + y.length;`,
        `  if (v > ${i + 3}) { return v - ${k + 5}; }`,
        `  return v % ${i + 11} ? v : ${k};`,
        '}',
      );
    }
    writeFileSync(join(dir, 'src', `f${i}.ts`), `${body.join('\n')}\n`, 'utf8');
  }
  const scan = await runScan(dir, DEFAULT_CONFIG, [], { noCache: true });
  assert.deepEqual(scan.failures, []);
  assert.ok(scan.findings.length > 0);
}));
