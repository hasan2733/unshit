import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { renderPhpPluginScript } from '../src/plugins/php-validator.js';

type Out = Array<{ ruleId: string }>

async function runPlugin(phpBin: string | null, phpBody: string): Promise<Out> {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-php-spawn-'));
  try {
    const bin = join(dir, 'bin');
    await mkdir(bin);
    if (phpBin !== null) {
      await writeFile(join(bin, 'php'), phpBin, 'utf8');
      await chmod(join(bin, 'php'), phpBody === 'exec' ? 0o755 : 0o644);
    }
    const script = join(dir, 'plugin.mjs');
    await writeFile(script, renderPhpPluginScript(), 'utf8');
    await writeFile(join(dir, 'a.php'), '<?php\n$a = 1;\n', 'utf8');
    const r = spawnSync(process.execPath, [script], {
      input: JSON.stringify({ files: [{ absPath: join(dir, 'a.php'), relPath: 'a.php' }] }),
      encoding: 'utf8',
      env: { PATH: bin },
    });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout) as Out;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('php plugin: a php binary that is not executable (EACCES) is not a syntax error', async () => {
  const out = await runPlugin('#!/bin/sh\nexit 0\n', 'noexec');
  assert.deepEqual(out.filter((f) => f.ruleId === 'php/syntax-error'), []);
});

test('php plugin: php missing from PATH (ENOENT) is not a syntax error', async () => {
  const out = await runPlugin(null, '');
  assert.deepEqual(out.filter((f) => f.ruleId === 'php/syntax-error'), []);
});

test('php plugin: a php that runs and rejects the file still reports a syntax error', async () => {
  const out = await runPlugin('#!/bin/sh\necho "PHP Parse error: syntax error on line 2" >&2\nexit 255\n', 'exec');
  const syntax = out.filter((f) => f.ruleId === 'php/syntax-error');
  assert.equal(syntax.length, 1);
});
