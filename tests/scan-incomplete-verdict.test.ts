import assert from 'node:assert/strict';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import ts from 'typescript';
import { main } from '../src/cli.js';
import { BUILTIN_DETECTORS } from '../src/detectors/index.js';

async function withProject(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-incomplete-verdict-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('scan with an unanalyzed file reports no grade and excludes it from totals', async (t) => {
  const dir = await withProject(t);
  await writeFile(join(dir, 'skip.ts'), 'const ordinary = 1;\n');
  await writeFile(join(dir, 'ok.ts'), 'const other = 2;\n');
  const detector = BUILTIN_DETECTORS.find((d) => d.id === 'ts/no-explicit-any')!;
  const original = detector.detect;
  t.mock.method(detector, 'detect', (ctx: Parameters<typeof original>[0]) => {
    if (ctx.files.length === 1 && ctx.files[0]?.relPath === 'skip.ts') throw new Error('synthetic detector unavailable');
    return original.call(detector, ctx);
  });
  const stdout = t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});

  assert.equal(await main(['scan', dir, '--format', 'json', '--no-cache']), 3);
  const parsed = JSON.parse(String(stdout.mock.calls[0]!.arguments[0]));
  assert.equal(parsed.score.incomplete, true);
  assert.equal(parsed.score.grade, null);
  assert.equal(parsed.score.totalFiles, 1);
  assert.deepEqual(parsed.score.notAnalyzed, [{ source: 'skip.ts', reason: 'synthetic detector unavailable' }]);
  assert.equal(await main(['pin', dir, '--no-cache']), 3);
  await assert.rejects(access(join(dir, 'unshit.baseline.json')), { code: 'ENOENT' });
});

test('requested deep analysis failure is explicit while syntactic fallback results remain', async (t) => {
  const dir = await withProject(t);
  await writeFile(join(dir, 'tsconfig.json'), '{"include":["*.ts"]}');
  await writeFile(join(dir, 'app.ts'), 'export const outward = 1;\n');
  await writeFile(join(dir, 'consumer.ts'), 'export const independent = 2;\n');
  const stdout = t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  t.mock.method(ts.sys, 'readDirectory', () => { throw new Error('synthetic project load unavailable'); });

  assert.equal(await main(['scan', dir, '--deep', '--format', 'json', '--no-cache']), 3);
  const parsed = JSON.parse(String(stdout.mock.calls[0]!.arguments[0]));
  assert.equal(parsed.score.incomplete, true);
  assert.equal(parsed.score.grade, null);
  assert.equal(parsed.score.deepFailure, 'synthetic project load unavailable');
  assert.ok(parsed.findings.some((finding: { ruleId: string }) => finding.ruleId === 'ts/unused-export'));
});
