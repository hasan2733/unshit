import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { DEFAULT_CONFIG } from '../src/config.js';
import type { Finding } from '../src/contracts.js';
import { runScan } from '../src/core/scanner.js';

const json = (value: unknown): string => JSON.stringify(value, null, 2);

async function scanTemp(files: Record<string, string>, dirs: string[] = []): Promise<Finding[]> {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-deps-cap-alias-'));
  try {
    for (const d of dirs) {
      await mkdir(join(dir, d), { recursive: true });
    }
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), content, 'utf8');
    }
    const scan = await runScan(dir, { ...DEFAULT_CONFIG }, [], { noCache: true });
    return scan.findings;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const unusedEvidence = (findings: Finding[]): string[] =>
  findings.filter((f) => f.ruleId === 'deps/unused-dependency').map((f) => f.evidence ?? '').sort();

const unlistedEvidence = (findings: Finding[]): string[] =>
  findings.filter((f) => f.ruleId === 'deps/unlisted-dependency').map((f) => f.evidence ?? '').sort();

/* ------------------------------------------------------------------ *
 * #26: Capacitor native runtime packages
 * ------------------------------------------------------------------ */

test('capacitor native packages are not flagged unused when @capacitor/core is declared', async () => {
  const findings = await scanTemp({
    'package.json': json({
      name: 'cap-app',
      dependencies: {
        '@capacitor/core': '^6.0.0',
        '@capacitor/android': '^6.0.0',
        '@capacitor/ios': '^6.0.0',
      },
    }),
    'src/main.ts': "import { Capacitor } from '@capacitor/core';\nexport const p = Capacitor.getPlatform();\n",
  });
  assert.deepEqual(unusedEvidence(findings), []);
});

test('capacitor native packages are not flagged unused when @capacitor/cli or capacitor.config.* exists', async () => {
  const withCli = await scanTemp({
    'package.json': json({
      name: 'cap-app',
      dependencies: { '@capacitor/android': '^6.0.0', '@capacitor/ios': '^6.0.0' },
      devDependencies: { '@capacitor/cli': '^6.0.0' },
    }),
    'src/main.ts': 'export const a = 1;\n',
  });
  assert.deepEqual(unusedEvidence(withCli), ['@capacitor/cli']);

  const withConfig = await scanTemp({
    'package.json': json({
      name: 'cap-app',
      dependencies: { '@capacitor/android': '^6.0.0', '@capacitor/ios': '^6.0.0' },
    }),
    'capacitor.config.ts': "export default { appId: 'com.example.app', appName: 'App' };\n",
    'src/main.ts': 'export const a = 1;\n',
  });
  assert.deepEqual(unusedEvidence(withConfig), []);
});

test('capacitor native packages are not flagged unused when android/ or ios/ directories exist, but are flagged otherwise', async () => {
  const withDirs = await scanTemp({
    'package.json': json({
      name: 'cap-app',
      dependencies: { '@capacitor/android': '^6.0.0', '@capacitor/ios': '^6.0.0' },
    }),
    'src/main.ts': 'export const a = 1;\n',
  }, ['android', 'ios']);
  assert.deepEqual(unusedEvidence(withDirs), []);

  const withoutSignals = await scanTemp({
    'package.json': json({
      name: 'plain-app',
      dependencies: { '@capacitor/android': '^6.0.0' },
    }),
    'src/main.ts': 'export const a = 1;\n',
  });
  assert.deepEqual(unusedEvidence(withoutSignals), ['@capacitor/android']);
});

/* ------------------------------------------------------------------ *
 * #25: Bundler alias imports and tsconfig.*.json paths
 * ------------------------------------------------------------------ */

test('unlisted-dependency ignores common bundler aliases (@/, ~/, ~~/) and (@@/) while still flagging real scoped packages', async () => {
  const findings = await scanTemp({
    'package.json': json({
      name: 'vite-nuxt-app',
      dependencies: { '@listed/pkg': '^1.0.0' },
    }),
    'src/main.ts': [
      "import { Button } from '@/components/Button';",
      "import { useAuth } from '~/composables/useAuth';",
      "import { db } from '~~/server/db';",
      "import type { User } from '@@/types/user';",
      "import { ok } from '@listed/pkg';",
      "import { missing } from '@scope/pkg';",
      'export const x = [Button, useAuth, db, ok, missing];',
      'export type U = User;',
    ].join('\n'),
  });
  assert.deepEqual(unlistedEvidence(findings), ["import '@scope/pkg'"]);
});

test('unlisted-dependency reads paths from tsconfig.*.json (e.g. tsconfig.app.json with JSONC comments)', async () => {
  const findings = await scanTemp({
    'package.json': json({ name: 'vue-app', dependencies: {} }),
    'tsconfig.json': json({
      files: [],
      references: [{ path: './tsconfig.app.json' }],
    }),
    'tsconfig.app.json': [
      '{',
      '  // App-level path aliases',
      '  "compilerOptions": {',
      '    "paths": {',
      '      "@app/*": ["./src/app/*"],',
      '      "@ui/button": ["./src/ui/button.ts"],',
      '    }',
      '  }',
      '}',
    ].join('\n'),
    'src/main.ts': [
      "import { helper } from '@app/helper';",
      "import { Btn } from '@ui/button';",
      "import { realMissing } from '@real-scope/missing-pkg';",
      'export const x = [helper, Btn, realMissing];',
    ].join('\n'),
  });
  assert.deepEqual(unlistedEvidence(findings), ["import '@real-scope/missing-pkg'"]);
});
