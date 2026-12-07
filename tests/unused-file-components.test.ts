import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_CONFIG } from '../src/config.js';
import { runScan } from '../src/core/scanner.js';

async function unusedFiles(files: Record<string, string>, include: string[] = DEFAULT_CONFIG.include): Promise<string[]> {
  const dir = await mkdtemp(join(tmpdir(), 'unshit-unused-sfc-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      const target = join(dir, name);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, 'utf8');
    }
    const result = await runScan(dir, { ...DEFAULT_CONFIG, include }, [], { noCache: true });
    return result.findings.filter((f) => f.ruleId === 'ts/unused-file').map((f) => f.file).sort();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const VUE = '<template><div>x</div></template>\n<script setup>\nconst a = 1;\n</script>\n';
const PKG = '{"name":"app","version":"1.0.0"}';

test('an orphan .vue file is reported and an imported one is not', async () => {
  const out = await unusedFiles({
    'package.json': PKG,
    'src/main.js': "import Used from './Used.vue';\nconsole.log(Used);\n",
    'src/Used.vue': VUE,
    'src/Orphan.vue': VUE,
  });
  assert.deepEqual(out, ['src/Orphan.vue']);
});

test('orphan .svelte and .astro files are reported', async () => {
  const out = await unusedFiles({
    'package.json': PKG,
    'src/main.js': "import A from './A.svelte';\nimport B from './B.astro';\nconsole.log(A, B);\n",
    'src/A.svelte': '<p>a</p>\n',
    'src/B.astro': '---\n---\n<p>b</p>\n',
    'src/DeadA.svelte': '<p>dead</p>\n',
    'src/DeadB.astro': '---\n---\n<p>dead</p>\n',
  }, [...DEFAULT_CONFIG.include, '.astro']); // .astro is read for imports by default; it is reported once it is in `include`
  assert.deepEqual(out, ['src/DeadA.svelte', 'src/DeadB.astro']);
});

test('a component imported through the @/ alias is not reported', async () => {
  const out = await unusedFiles({
    'package.json': PKG,
    'src/main.js': "import X from '@/components/X.vue';\nconsole.log(X);\n",
    'src/components/X.vue': VUE,
  });
  assert.deepEqual(out, []);
});

test('components loaded by import.meta.glob are not reported', async () => {
  const out = await unusedFiles({
    'package.json': PKG,
    'src/app.js': "const pages = import.meta.glob('./Pages/**/*.vue');\nconsole.log(pages);\n",
    'src/Pages/Home.vue': VUE,
    'src/Pages/Admin/Users.vue': VUE,
    'src/Other/Dead.vue': VUE,
  });
  assert.deepEqual(out, ['src/Other/Dead.vue']);
});

test('components behind a template-literal import() are not reported', async () => {
  const out = await unusedFiles({
    'package.json': PKG,
    'src/app.js': 'export const load = (n) => import(`./views/${n}.vue`);\n',
    'src/views/Home.vue': VUE,
    'src/other/Dead.vue': VUE,
  });
  assert.deepEqual(out, ['src/other/Dead.vue']);
});

test('a component named in a quoted path through a custom alias is not reported', async () => {
  const out = await unusedFiles({
    'package.json': PKG,
    'src/main.js': "import Card from '~ui/Card.vue';\nconsole.log(Card);\n",
    'src/ui/Card.vue': VUE,
  });
  assert.deepEqual(out, []);
});

test('in a Nuxt project, files under components/ are auto-registered and not reported', async () => {
  const out = await unusedFiles({
    'package.json': '{"name":"app","version":"1.0.0","dependencies":{"nuxt":"3.0.0"}}',
    'components/Auto.vue': VUE,
    'src/main.js': 'console.log(1);\n',
    'src/Dead.vue': VUE,
  });
  assert.deepEqual(out, ['src/Dead.vue']);
});
