import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_CONFIG } from '../src/config.js';
import type { Finding } from '../src/contracts.js';
import { evaluateGuard } from '../src/core/pinner.js';
import { runScan, type ScanResult } from '../src/core/scanner.js';

async function scanUnused(
  files: Record<string, string>,
  extraInclude: string[] = [],
): Promise<string[]> {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-guard-unused-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      await mkdir(dirname(join(dir, name)), { recursive: true });
      await writeFile(join(dir, name), content, 'utf8');
    }
    const config = extraInclude.length > 0
      ? { ...DEFAULT_CONFIG, include: [...DEFAULT_CONFIG.include, ...extraInclude] }
      : DEFAULT_CONFIG;
    const scan = await runScan(dir, config, [], { noCache: true });
    return scan.findings
      .filter((f) => f.ruleId === 'ts/unused-file')
      .map((f) => f.file)
      .sort();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('#64: evaluateGuard without baseline includes info findings when changedFiles or changedLineRanges are active', () => {
  const infoFinding: Finding = {
    ruleId: 'slop/todo-comment',
    category: 'slop',
    tier: 'structural',
    severity: 'info',
    fixability: 'manual',
    confidence: 0.9,
    file: 'src/a.ts',
    span: { line: 5, column: 1 },
    message: 'TODO left in code',
    evidence: '// TODO: fix',
  };
  const scan: ScanResult = {
    rootDir: '/tmp',
    config: DEFAULT_CONFIG,
    files: [],
    findings: [infoFinding],
    detectors: [],
    notAnalyzed: [],
  };

  const fileScoped = evaluateGuard(scan, null, new Set(['src/a.ts']));
  assert.equal(fileScoped.passed, false);
  assert.equal(fileScoped.newFindings.length, 1);
  assert.equal(fileScoped.newFindings[0]!.ruleId, 'slop/todo-comment');

  const lineScoped = evaluateGuard(
    scan,
    null,
    new Set(['src/a.ts']),
    new Map([['src/a.ts', [{ start: 4, end: 6 }]]]),
  );
  assert.equal(lineScoped.passed, false);
  assert.equal(lineScoped.newFindings.length, 1);

  const unscoped = evaluateGuard(scan, null);
  assert.equal(unscoped.passed, true);
  assert.equal(unscoped.newFindings.length, 0);
});

test('#27: ts/unused-file ignores test helpers, service workers, and extension entry points', async () => {
  const unused = await scanUnused({
    'package.json': JSON.stringify({
      name: 'ext-app',
      main: 'src/index.ts',
      browser: './src/browser-entry.ts',
    }),
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'Ext',
      version: '1.0.0',
      background: { service_worker: 'background.js' },
      content_scripts: [{ matches: ['<all_urls>'], js: ['content.js'] }],
      action: { default_popup: 'popup.html' },
    }),
    'popup.html': '<!doctype html><html><body><script src="popup.js"></script></body></html>\n',
    'popup.ts': 'console.log("popup");\n',
    'background.ts': 'console.log("bg");\n',
    'content.ts': 'console.log("content");\n',
    'src/index.ts': "navigator.serviceWorker.register('./custom-sw.js');\n",
    'src/browser-entry.ts': 'export const browserOnly = true;\n',
    'src/custom-sw.ts': 'self.addEventListener("fetch", () => {});\n',
    'src/sw.ts': 'self.addEventListener("install", () => {});\n',
    'src/service-worker.js': 'self.addEventListener("activate", () => {});\n',
    'entrypoints/options.ts': 'console.log("wxt entrypoint");\n',
    'test/helpers/mock-dom.ts': 'export const mockDom = () => {};\n',
    'test/feature.test.ts': "import { mockDom } from './helpers/mock-dom';\nmockDom();\n",
    'tests/fixtures/seed.ts': 'export const seed = {};\n',
    'src/orphan.ts': 'export const trulyUnused = 42;\n',
  });
  assert.deepEqual(unused, ['src/orphan.ts']);
});
