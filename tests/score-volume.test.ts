import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { computeScore } from '../src/core/scorer.js';
import type { FileEntry, Finding } from '../src/contracts.js';

const ROOT = resolve(fileURLToPath(import.meta.url), '../../..');
const BIN = join(ROOT, 'bin', 'unshit.js');

function finding(severity: Finding['severity']): Finding {
  return {
    ruleId: 'react/god-file',
    category: 'architecture',
    tier: 'heuristic',
    severity,
    fixability: 'ai',
    confidence: 0.9,
    file: 'src/big.ts',
    span: { line: 1, column: 1 },
    message: 'x',
    evidence: 'x',
  };
}

function filesOf(lineCount: number, count = 1): FileEntry[] {
  return Array.from({ length: count }, (_, i) => ({
    absPath: `/p/f${i}.ts`,
    relPath: `f${i}.ts`,
    ext: '.ts',
    content: '',
    lines: Array.from({ length: lineCount }, () => 'x'),
  }));
}

test('a codebase with no findings still scores 100', () => {
  const score = computeScore(filesOf(4000, 10), []);
  assert.equal(score.score, 100);
  assert.equal(score.grade, 'A');
});

test('finding volume counts: size cannot dilute nine warnings into an A', () => {
  const findings = Array.from({ length: 9 }, () => finding('warn'));
  const large = computeScore(filesOf(4000, 10), findings);
  assert.ok(large.score < 90, `score ${large.score}`);
  assert.ok((large.absolutePenalty ?? 0) > 0);
});

test('hundreds of open findings never hold a passing grade, whatever the size', () => {
  const findings = Array.from({ length: 600 }, () => finding('warn'));
  const huge = computeScore(filesOf(10000, 100), findings);
  assert.ok(huge.score < 62, `score ${huge.score}`);
  assert.ok(huge.grade === 'D' || huge.grade === 'F', `grade ${huge.grade}`);
});

test('more findings never score higher than fewer on the same codebase', () => {
  const files = filesOf(4000, 10);
  let previous = 101;
  for (const n of [0, 1, 5, 20, 100, 600]) {
    const { score } = computeScore(files, Array.from({ length: n }, () => finding('warn')));
    assert.ok(score <= previous, `${n} findings scored ${score} after ${previous}`);
    previous = score;
  }
});

test('`score --strict` is still accepted and gives the same result as the default', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unshit-strict-'));
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{"name":"x"}', 'utf8');
    for (let f = 0; f < 3; f++) {
      writeFileSync(
        join(dir, `src/big${f}.ts`),
        Array.from({ length: 400 }, (_, i) => `const v${f}_${i} = ${i};`).join('\n'),
        'utf8',
      );
    }
    const run = (extra: string[]) => spawnSync(process.execPath, [BIN, 'score', dir, '--json', '--no-cache', ...extra], { encoding: 'utf8' });
    const plain = run([]);
    const strict = run(['--strict']);
    assert.equal(plain.status, 0, plain.stderr);
    assert.equal(strict.status, 0, strict.stderr);
    assert.deepEqual(JSON.parse(strict.stdout), JSON.parse(plain.stdout));
    assert.equal(spawnSync(process.execPath, [BIN, 'scan', dir, '--strict'], { encoding: 'utf8' }).status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
