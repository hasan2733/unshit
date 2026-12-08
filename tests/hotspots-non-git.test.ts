import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { DEFAULT_CONFIG } from '../src/config.js';
import type { FileEntry, Finding } from '../src/contracts.js';
import { computeHotspots } from '../src/core/hotspots.js';
import type { ScanResult } from '../src/core/scanner.js';

const execFileAsync = promisify(execFile);

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-hotspots-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync('git', args, { cwd });
}

function runCli(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const cliPath = resolve(import.meta.dirname, '../../bin/unshit.js');
  const result = spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

async function writeProject(dir: string): Promise<void> {
  await writeFile(join(dir, 'package.json'), '{"name":"p","version":"1.0.0"}\n', 'utf8');
  await writeFile(join(dir, 'a.ts'), 'export const a = 1;\n', 'utf8');
}

function fileEntry(dir: string, relPath: string, lineCount: number): FileEntry {
  const lines = Array.from({ length: lineCount }, (_, i) => `export const v${i} = ${i};`);
  return { absPath: join(dir, relPath), relPath, ext: '.ts', content: lines.join('\n') + '\n', lines };
}

function finding(file: string, severity: Finding['severity']): Finding {
  return {
    ruleId: 'ts/no-explicit-any',
    category: 'types',
    tier: 'structural',
    severity,
    fixability: 'safe',
    confidence: 1,
    file,
    span: { line: 1, column: 1 },
    message: 'Explicit any',
    evidence: file,
  };
}

test('hotspots outside a git work tree says churn is unavailable and no row claims a commit count', async () => {
  await withTempDir(async (dir) => {
    await writeProject(dir);
    const { status, stdout } = runCli(['hotspots', dir, '--no-cache']);
    assert.equal(status, 0);
    const [header, ...rows] = stdout.trim().split('\n');
    assert.match(header!, /churn: unavailable \(not a git work tree\)/);
    assert.ok(rows.length > 0, 'expected at least one hotspot row');
    assert.ok(rows.some((row) => row.includes('a.ts')));
    for (const row of rows) {
      assert.doesNotMatch(row, /commits|churn/);
    }
  });
});

test('hotspots inside a git repo with one commit shows a real commit count', async () => {
  await withTempDir(async (dir) => {
    await writeProject(dir);
    await git(dir, ['init', '-q']);
    await git(dir, ['config', 'user.email', 'test@example.com']);
    await git(dir, ['config', 'user.name', 'Test']);
    await git(dir, ['add', '-A']);
    await git(dir, ['commit', '-qm', 'init']);
    const { status, stdout } = runCli(['hotspots', dir, '--no-cache']);
    assert.equal(status, 0);
    assert.doesNotMatch(stdout, /unavailable/);
    assert.match(stdout, /a\.ts — churn: 1 commits \/ 1 lines/);
  });
});

test('computeHotspots without churn ranks by finding density alone', async () => {
  await withTempDir(async (dir) => {
    const scan: ScanResult = {
      rootDir: dir,
      config: DEFAULT_CONFIG,
      files: [fileEntry(dir, 'few.ts', 20), fileEntry(dir, 'many.ts', 20), fileEntry(dir, 'none.ts', 20)],
      findings: [finding('few.ts', 'info'), finding('many.ts', 'error'), finding('many.ts', 'warn')],
      detectors: [],
      notAnalyzed: [],
    };
    const hotspots = await computeHotspots(dir, scan, { churn: false });
    assert.deepStrictEqual(hotspots.map((h) => h.file), ['many.ts', 'few.ts', 'none.ts']);
    assert.equal(hotspots[0]!.score, ((4 + 2) / 20) * 100);
    assert.equal(hotspots[1]!.score, (0.5 / 20) * 100);
    assert.equal(hotspots[2]!.score, 0);
  });
});
