import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { renderShellPluginScript } from '../src/plugins/shell-validator.js';

async function syntaxFindings(bashBody: string | null, executable: boolean): Promise<Array<{ ruleId: string }>> {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-sh-spawn-'));
  try {
    const bin = join(dir, 'bin');
    await mkdir(bin);
    if (bashBody !== null) {
      await writeFile(join(bin, 'bash'), bashBody, 'utf8');
      await chmod(join(bin, 'bash'), executable ? 0o755 : 0o644);
    }
    const script = join(dir, 'plugin.mjs');
    await writeFile(script, renderShellPluginScript(), 'utf8');
    await writeFile(join(dir, 'a.sh'), '#!/bin/sh\necho ok\n', 'utf8');
    const r = spawnSync(process.execPath, [script], {
      input: JSON.stringify({ files: [{ absPath: join(dir, 'a.sh'), relPath: 'a.sh' }] }),
      encoding: 'utf8',
      env: { PATH: bin },
    });
    assert.equal(r.status, 0, r.stderr);
    return (JSON.parse(r.stdout) as Array<{ ruleId: string }>).filter((f) => f.ruleId === 'shell/syntax-error');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('shell plugin: a non-executable bash (EACCES) is not a syntax error', async () => {
  assert.deepEqual(await syntaxFindings('#!/bin/sh\nexit 0\n', false), []);
});

test('shell plugin: bash missing (ENOENT) is not a syntax error', async () => {
  assert.deepEqual(await syntaxFindings(null, false), []);
});

test('shell plugin: a bash that runs and rejects the file still reports a syntax error', async () => {
  const found = await syntaxFindings('#!/bin/sh\necho "line 2: syntax error" >&2\nexit 2\n', true);
  assert.equal(found.length, 1);
});
