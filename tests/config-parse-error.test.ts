import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '../../..');
const BIN = join(ROOT, 'bin', 'unshit.js');

function run(args: string[], cwd: string) {
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
}

test('cli: a malformed unshit.config.json names the config file and exits non-zero, with no stack trace', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-config-parse-error-'));
  try {
    await writeFile(join(dir, 'package.json'), '{"name":"p","version":"1.0.0"}', 'utf8');
    await writeFile(join(dir, 'unshit.config.json'), '{bad json,}', 'utf8');

    const r = run(['scan', '.', '--no-cache'], dir);

    assert.notEqual(r.status, 0, r.stderr);
    assert.match(r.stderr, /unshit\.config\.json/, `expected the config path in the error, got: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, /\bat \S+:\d+:\d+\)?/, `expected no stack trace in the error, got: ${r.stderr}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cli: a valid unshit.config.json still loads and scans normally', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-config-parse-ok-'));
  try {
    await writeFile(join(dir, 'package.json'), '{"name":"p","version":"1.0.0"}', 'utf8');
    await writeFile(join(dir, 'unshit.config.json'), '{"exclude":["node_modules"]}', 'utf8');
    await writeFile(join(dir, 'ok.ts'), 'export const x = 1;\n', 'utf8');

    const r = run(['scan', '.', '--no-cache'], dir);

    assert.equal(r.status, 0, r.stderr);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
