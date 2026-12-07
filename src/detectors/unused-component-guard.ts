import { posix } from 'node:path';
import type { DetectorContext, FileEntry } from '../contracts.js';
import { basenameOf, directoryOf } from '../core/project-paths.js';
import { readManifest } from './dead-exports/utils.js';

/**
 * Single-file components (.vue, .svelte, .astro) are loaded by more than static
 * imports: `import.meta.glob`, `require.context`, template-literal `import()`,
 * bundler aliases the import graph does not resolve, and framework auto-registration.
 * `ts/unused-file` only reports a component when none of these could reach it.
 */

const GLOB_CALL_RE = /(?:import\.meta\.glob|require\.context)\s*\(([^)]*)\)/g;
const STRING_RE = /["'`]([^"'`\n]+)["'`]/g;
const TEMPLATE_IMPORT_RE = /import\s*\(\s*`([^`]*\$\{[^`]*)`/g;

function globToRegExp(glob: string): RegExp {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        out += '.*';
        i++;
        if (glob[i + 1] === '/') i++;
      } else out += '[^/]*';
    } else if (c === '?') out += '[^/]';
    else if (c === '{') out += '(?:';
    else if (c === '}') out += ')';
    else if (c === ',') out += out.lastIndexOf('(?:') > out.lastIndexOf(')') ? '|' : ',';
    else out += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}

function resolveBase(spec: string, fromDir: string): string | null {
  if (spec.startsWith('.')) return posix.normalize(posix.join(fromDir, spec));
  if (spec.startsWith('/')) return spec.slice(1);
  if (spec.startsWith('@/')) return `src/${spec.slice(2)}`;
  return null;
}

function hasNuxt(ctx: DetectorContext): boolean {
  if (ctx.files.some((f) => /(^|\/)nuxt\.config\.[cm]?[jt]s$/.test(f.relPath))) return true;
  for (const rel of new Set(['package.json', ...(ctx.manifests ?? [])])) {
    if (!rel.endsWith('package.json')) continue;
    const pkg = readManifest(ctx.rootDir, rel);
    const deps = Object.assign({}, ...['dependencies', 'devDependencies'].map((k) => pkg?.[k])) as object;
    if (Object.hasOwn(deps, 'nuxt') || Object.hasOwn(deps, '@nuxt/kit')) return true;
  }
  return false;
}

/** Returns a predicate: true when something other than a static import may load the component. */
export function componentMayBeLoadedIndirectly(ctx: DetectorContext, candidates: FileEntry[]): (rel: string) => boolean {
  if (candidates.length === 0) return () => false;
  const globs: RegExp[] = [];
  const templatePrefixes: string[] = [];
  const sources = [...ctx.files, ...(ctx.usageSources ?? [])];
  for (const file of sources) {
    const dir = directoryOf(file.relPath);
    if (file.content.includes('glob') || file.content.includes('require.context')) {
      for (const call of file.content.matchAll(GLOB_CALL_RE)) {
        for (const lit of (call[1] ?? '').matchAll(STRING_RE)) {
          const spec = lit[1]!;
          if (spec.startsWith('!')) continue;
          const base = resolveBase(spec, dir);
          if (base) globs.push(globToRegExp(base));
        }
      }
    }
    if (file.content.includes('import(`')) {
      for (const m of file.content.matchAll(TEMPLATE_IMPORT_RE)) {
        const head = (m[1] ?? '').split('${')[0] ?? '';
        const base = resolveBase(head, dir);
        if (base) templatePrefixes.push(base);
      }
    }
  }
  const nuxt = hasNuxt(ctx);
  const names = new Map<string, RegExp>();
  for (const c of candidates) {
    const base = basenameOf(c.relPath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    names.set(c.relPath, new RegExp(`["'\`/]${base}["'\`]`));
  }
  return (rel: string): boolean => {
    if (globs.some((re) => re.test(rel))) return true;
    if (templatePrefixes.some((p) => rel.startsWith(p))) return true;
    if (nuxt && /(^|\/)(components|app)(\/|\.vue$)/.test(rel)) return true;
    const re = names.get(rel);
    // A quoted mention of the file name (`'./Foo.vue'`, `'~/ui/Foo.vue'`) in another file counts as a reference.
    return Boolean(re && sources.some((f) => f.relPath !== rel && re.test(f.content)));
  };
}
