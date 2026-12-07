import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '../../..');
const BIN = join(ROOT, 'bin', 'unshit.js');

function run(args: string[], cwd = ROOT) {
  return spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
}

const FILES: Record<string, string> = {
  'package.json': '{"name":"p","version":"1.0.0","main":"src/main.ts"}\n',
  'src/main.ts': "import { used } from './used';\nconsole.log(used);\n",
  'src/used.ts': 'export const used = 1;\n',
  'src/orphan.ts': 'const orphan = 2;\nconsole.log(orphan);\n',
};

async function project(git: boolean, fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-delete-'));
  try {
    for (const [name, content] of Object.entries(FILES)) {
      await mkdir(dirname(join(dir, name)), { recursive: true });
      await writeFile(join(dir, name), content, 'utf8');
    }
    if (git) {
      const g = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: dir, stdio: 'ignore' });
      g('init', '-q');
      g('add', '-A');
      g('commit', '-q', '-m', 'init');
    }
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('fix --apply never deletes a file unless --delete-files is passed', async () => {
  await project(true, async (dir) => {
    const r = run(['fix', dir, '--apply']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(existsSync(join(dir, 'src/orphan.ts')), true);
    assert.match(r.stdout, /not deleted/);
    assert.match(r.stdout, /--delete-files/);
  });
});

test('fix --apply --delete-files deletes the unused file inside a git working tree', async () => {
  await project(true, async (dir) => {
    const r = run(['fix', dir, '--apply', '--delete-files']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(existsSync(join(dir, 'src/orphan.ts')), false);
    assert.equal(existsSync(join(dir, 'src/used.ts')), true);
  });
});

test('fix --apply --delete-files refuses outside a git working tree and deletes nothing', async () => {
  await project(false, async (dir) => {
    const r = run(['fix', dir, '--apply', '--delete-files']);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /git working tree/);
    assert.equal(existsSync(join(dir, 'src/orphan.ts')), true);
  });
});

test('fix --apply outside git leaves a one-file project intact', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-onefile-'));
  try {
    await writeFile(join(dir, 'index.ts'), 'console.log(1);\n', 'utf8');
    const r = run(['fix', dir, '--apply']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(existsSync(join(dir, 'index.ts')), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('fix --help prints help and changes nothing', async () => {
  await project(true, async (dir) => {
    const r = run(['fix', '--help'], dir);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^unshit <command>/);
    assert.match(r.stdout, /--delete-files/);
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' }), '');
  });
});

test('fix rejects unknown options instead of ignoring them', async () => {
  await project(true, async (dir) => {
    const r = run(['fix', dir, '--aply']);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /unknown option --aply/);
  });
});
