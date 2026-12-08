import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_CONFIG } from '../src/config.js';
import { formatScanOutput } from '../src/core/reporters.js';
import { computeScore } from '../src/core/scorer.js';
import { runScan } from '../src/core/scanner.js';

async function withProject<T>(files: Record<string, string>, run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-empty-scan-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      await mkdir(dirname(join(dir, name)), { recursive: true });
      await writeFile(join(dir, name), content, 'utf8');
    }
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('a scan that analyzed no files is incomplete, says so, and prints no grade', async () => {
  const scan = await withProject({
    'package.json': '{"name":"e","version":"1.0.0"}\n',
    // `vendor` is a default exclude, so this project contributes no analyzed file at all.
    'src/vendor/lib.ts': 'export const v = 1;\n',
  }, (dir) => runScan(dir, DEFAULT_CONFIG));

  const score = computeScore(scan.files, scan.findings, { notAnalyzed: scan.notAnalyzed });
  const human = formatScanOutput(scan.findings, score, 'human');
  assert.equal(score.totalFiles, 0, 'no file should be analyzed');
  assert.equal(score.incomplete, true, 'a zero-file scan must be incomplete');
  assert.equal(score.grade, null, 'a zero-file scan must not carry a grade');
  assert.match(human, /INCOMPLETE/);
  assert.match(human, /no files analyzed/);
  assert.doesNotMatch(human, /Grade [A-F]/);
});

test('a scan with analyzed files still carries a grade', async () => {
  const scan = await withProject({
    'package.json': '{"name":"e","version":"1.0.0"}\n',
    'src/app.js': 'export const a = 1;\n',
  }, (dir) => runScan(dir, DEFAULT_CONFIG));

  const score = computeScore(scan.files, scan.findings, { notAnalyzed: scan.notAnalyzed });
  assert.ok(score.totalFiles > 0);
  assert.ok(score.grade, 'a normal scan keeps its grade');
  assert.equal(score.incomplete, undefined);
});
