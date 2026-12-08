import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_CONFIG } from '../src/config.js';
import { runScan } from '../src/core/scanner.js';

const orphan = 'const y = 2;\nconsole.log(y);\n';
const used = 'export const a = 1;\n';
const importsUsed = 'import { a } from "../src/used.js";\nconsole.log(a);\n';

async function withProject<T>(files: Record<string, string>, run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-test-entries-'));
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

async function unusedFiles(files: Record<string, string>): Promise<string[]> {
  return withProject(files, async (dir) => {
    const scan = await runScan(dir, DEFAULT_CONFIG);
    return scan.findings.filter((f) => f.ruleId === 'ts/unused-file').map((f) => f.file).sort();
  });
}

test('a test file named *_test.* is run by the test runner, so it is not unused', async () => {
  assert.deepEqual(await unusedFiles({
    'package.json': '{"name":"r","main":"src/used.js"}\n',
    'src/used.js': used,
    'tests/Unit/math_test.js': importsUsed,
    'tests/Unit/math_spec.cjs': importsUsed,
  }), []);
});

test('a tool config loaded by name is not unused', async () => {
  assert.deepEqual(await unusedFiles({
    'package.json': '{"name":"r","main":"src/used.js"}\n',
    'src/used.js': used,
    'gulpfile.js': 'exports.default = () => {};\n',
    'Gruntfile.js': 'module.exports = () => {};\n',
    'webpack.mix.js': 'module.exports = {};\n',
  }), []);
});

test('a real orphan next to those entry files is still reported', async () => {
  assert.deepEqual(await unusedFiles({
    'package.json': '{"name":"r","main":"src/used.js"}\n',
    'src/used.js': used,
    'tests/Unit/math_test.js': importsUsed,
    'gulpfile.js': 'exports.default = () => {};\n',
    'src/orphan.js': orphan,
  }), ['src/orphan.js']);
});
