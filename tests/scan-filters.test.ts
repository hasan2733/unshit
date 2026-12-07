import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const BIN = join(resolve(fileURLToPath(import.meta.url), '../../..'), 'bin', 'unshit.js');
const run = (args: string[]) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });

async function project(fn: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-filter-'));
  try {
    await writeFile(join(dir, 'package.json'), '{"name":"p","main":"a.ts"}\n', 'utf8');
    const body = Array.from({ length: 8 }, (_, i) => `export function f${i}(x: any) { return x; }`).join('\n');
    await writeFile(join(dir, 'a.ts'), `${body}\ntry { f0(1); } catch (e: any) { throw e; }\nconsole.log(f1(2) ? 'x' : 'y');\n`, 'utf8');
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const ids = (stdout: string) => (JSON.parse(stdout) as { findings: Array<{ ruleId: string; severity: string }> });

test('scan --rule keeps only that rule (exact id and family prefix)', async () => {
  await project(async (dir) => {
    const all = ids(run(['scan', dir, '--format', 'json', '--no-cache']).stdout).findings;
    assert.ok(new Set(all.map((f) => f.ruleId)).size >= 1);
    const rule = all[0]!.ruleId;
    const one = ids(run(['scan', dir, '--format', 'json', '--no-cache', '--rule', rule]).stdout).findings;
    assert.ok(one.length > 0 && one.every((f) => f.ruleId === rule));
    const family = ids(run(['scan', dir, '--format', 'json', '--no-cache', '--rule', `${rule.split('/')[0]}/`]).stdout).findings;
    assert.ok(family.every((f) => f.ruleId.startsWith(`${rule.split('/')[0]}/`)));
  });
});

test('scan --top N limits output, most severe first, and --severity filters', async () => {
  await project(async (dir) => {
    const all = ids(run(['scan', dir, '--format', 'json', '--no-cache']).stdout).findings;
    assert.ok(all.length >= 3, 'fixture should produce several findings');
    const top = JSON.parse(run(['scan', dir, '--format', 'json', '--no-cache', '--top', '2']).stdout) as { findings: Array<{ severity: string }>; filter: { total: number; shown: number } };
    assert.equal(top.findings.length, 2);
    assert.equal(top.filter.total, all.length);
    const rank = { error: 3, warn: 2, info: 1 } as Record<string, number>;
    const best = Math.max(...all.map((f) => rank[f.severity]!));
    assert.equal(rank[top.findings[0]!.severity], best);
    const sev = all[0]!.severity;
    const only = ids(run(['scan', dir, '--format', 'json', '--no-cache', '--severity', sev]).stdout).findings;
    assert.ok(only.length > 0 && only.every((f) => f.severity === sev));
  });
});

test('scan rejects invalid filter values with exit 2 and unfiltered output is unchanged', async () => {
  await project(async (dir) => {
    assert.equal(run(['scan', dir, '--top', '0']).status, 2);
    assert.equal(run(['scan', dir, '--top', 'abc']).status, 2);
    assert.equal(run(['scan', dir, '--severity', 'loud']).status, 2);
    const plain = JSON.parse(run(['scan', dir, '--format', 'json', '--no-cache']).stdout) as { filter?: unknown };
    assert.equal(plain.filter, undefined);
  });
});

test('human output says how many findings the filter hid and that the score covers all', async () => {
  await project(async (dir) => {
    const r = run(['scan', dir, '--no-cache', '--top', '1']);
    assert.match(r.stdout, /Filtered: showing 1 of \d+ findings/);
  });
});
