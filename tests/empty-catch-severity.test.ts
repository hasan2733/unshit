import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runScan } from '../src/core/scanner.js';
import { DEFAULT_CONFIG } from '../src/config.js';

async function scanSource(source: string) {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-empty-catch-'));
  try {
    await mkdir(join(dir, 'src'));
    await writeFile(join(dir, 'src', 'a.ts'), source, 'utf8');
    const result = await runScan(dir, DEFAULT_CONFIG, [], { noCache: true });
    return result.findings.filter((f) => f.ruleId === 'slop/redundant-catch');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('an empty catch is advisory and manual, not a warning with a fixer that skips it', async () => {
  const hits = await scanSource('export function close(s: { destroy(): void }) {\n  try { s.destroy(); } catch {}\n}\n');
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.severity, 'info');
  assert.equal(hits[0]!.fixability, 'manual');
});

test('an empty catch with a comment stating why is not reported', async () => {
  const hits = await scanSource('export function close(s: { destroy(): void }) {\n  try { s.destroy(); } catch { /* already closed */ }\n}\n');
  assert.deepEqual(hits, []);
});

test('a rethrow-only catch is still a warning with a safe fix', async () => {
  const hits = await scanSource('export function f() {\n  try { g(); } catch (e) { throw e; }\n}\ndeclare function g(): void;\n');
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.severity, 'warn');
  assert.equal(hits[0]!.fixability, 'safe');
});
