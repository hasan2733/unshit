import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_CONFIG } from '../src/config.js';
import { runScan } from '../src/core/scanner.js';

const BIG = Array.from({ length: 450 }, (_, i) => `export type T${i} = { a${i}: string };`).join('\n') + '\n';

test('react/god-file skips generated declaration files but still flags big source files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-god-dts-'));
  try {
    await mkdir(join(dir, 'types'), { recursive: true });
    for (const name of ['types/options.d.ts', 'types/options.d.mts', 'types/options.d.cts']) {
      await writeFile(join(dir, name), BIG, 'utf8');
    }
    await writeFile(join(dir, 'types/big.ts'), BIG, 'utf8');
    const scan = await runScan(dir, DEFAULT_CONFIG, [], { noCache: true });
    const files = scan.findings.filter((f) => f.ruleId === 'react/god-file').map((f) => f.file);
    assert.deepEqual(files, ['types/big.ts']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
