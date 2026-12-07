import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { DetectorContext, FileEntry } from '../../contracts.js';
import { matchesExclude } from '../../core/exclude.js';
import {
  safeReaddir,
  readManifest,
  resolveSpecToFile,
  posixDirname,
  addPkgEntryTargets,
  addScriptEntryTargets,
  isPluginOrIntegrationFile,
  isFrameworkEntryPath,
  nextConventionFiles,
  isToolLoadedFile,
  isTestConventionEntry,
  isRootEntry,
  collectHtmlScriptTargets,
  CONFIG_FILE_RE,
  CONFIG_SETUP_RE,
  CONFIG_SETUP_QUOTED_RE,
  SCRIPT_RUNNER_RE,
} from './utils.js';
import { dockerCopies, nearestPackageDeclares } from '../unused-file-refs.js';

const DISK_MANIFEST_NAMES = new Set(['package.json', 'pnpm-workspace.yaml', 'tsconfig.json', 'manifest.json']);

function diskManifestFiles(ctx: DetectorContext): Set<string> {
  const out = new Set<string>();
  const walk = (dir: string): void => {
    const entries = safeReaddir(dir);
    if (!entries) return;
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = join(dir, entry.name);
      const rel = relative(ctx.rootDir, full).replaceAll('\\', '/');
      if (matchesExclude(rel, entry.name, ctx.config.exclude)) continue;
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && DISK_MANIFEST_NAMES.has(entry.name)) out.add(rel);
    }
  };
  walk(ctx.rootDir);
  return out;
}

function addExtensionManifestTargets(
  entries: Set<string>,
  files: Set<string>,
  dir: string,
  manifest: Record<string, unknown>,
): void {
  const addTarget = (spec: unknown): void => {
    if (typeof spec !== 'string' || !spec.trim()) return;
    const target = resolveSpecToFile(dir, spec, files)
      ?? resolveSpecToFile(dir, spec.replace(/\.[cm]?js$/i, ''), files);
    if (target) entries.add(target);
  };
  const bg = manifest.background;
  if (bg && typeof bg === 'object' && !Array.isArray(bg)) {
    const b = bg as Record<string, unknown>;
    addTarget(b.service_worker);
    if (Array.isArray(b.scripts)) for (const s of b.scripts) addTarget(s);
  }
  if (Array.isArray(manifest.content_scripts)) {
    for (const cs of manifest.content_scripts) {
      if (!cs || typeof cs !== 'object' || Array.isArray(cs)) continue;
      const js = (cs as Record<string, unknown>).js;
      if (Array.isArray(js)) for (const s of js) addTarget(s);
    }
  }
  for (const key of ['action', 'browser_action', 'page_action'] as const) {
    const act = manifest[key];
    if (act && typeof act === 'object' && !Array.isArray(act)) {
      addTarget((act as Record<string, unknown>).default_popup);
    }
  }
}

function manifestEntryFiles(ctx: DetectorContext, files: Set<string>, typeEntries: Set<string>): Set<string> {
  const entries = new Set<string>();
  const rels = new Set<string>(ctx.manifests ?? []);
  rels.add('package.json');
  for (const rel of diskManifestFiles(ctx)) rels.add(rel);
  for (const rel of rels) {
    const manifest = readManifest(ctx.rootDir, rel);
    if (!manifest) continue;
    const dir = posixDirname(rel);
    if (rel.endsWith('manifest.json')) {
      addExtensionManifestTargets(entries, files, dir, manifest);
      continue;
    }
    addPkgEntryTargets(entries, files, dir, manifest, typeEntries);
    addScriptEntryTargets(entries, files, dir, manifest);
  }
  return entries;
}

function configSetupEntryFiles(files: FileEntry[], fileSet: Set<string>): Set<string> {
  const entries = new Set<string>();
  for (const file of files) {
    if (!CONFIG_FILE_RE.test(file.relPath)) continue;
    const dir = posixDirname(file.relPath);
    for (const m of file.content.matchAll(CONFIG_SETUP_RE)) {
      if (m[2] !== undefined) {
        for (const qm of m[2].matchAll(CONFIG_SETUP_QUOTED_RE)) {
          const target = resolveSpecToFile(dir, (qm[1] ?? '').replace(/^<rootDir>\/?/, ''), fileSet);
          if (target) entries.add(target);
        }
      } else {
        const target = resolveSpecToFile(dir, m[3] ?? m[4] ?? '', fileSet);
        if (target) entries.add(target);
      }
    }
  }
  return entries;
}

function moduleMapperEntryFiles(files: FileEntry[]): Set<string> {
  const entries = new Set<string>();
  const patternsByFile = new Map<string, RegExp[]>();
  const patternRe = /['"`]([^'"`]+)['"`]/g;
  for (const file of files) {
    if (!CONFIG_FILE_RE.test(file.relPath)) continue;
    const patterns: RegExp[] = [];
    for (const m of file.content.matchAll(patternRe)) {
      const pattern = m[1] ?? '';
      if (!pattern.startsWith('^') || !pattern.endsWith('$')) continue;
      try {
        patterns.push(new RegExp(pattern));
      } catch {
        // Invalid pattern: skip it instead of failing the whole scan.
      }
    }
    if (patterns.length > 0) patternsByFile.set(file.relPath, patterns);
  }
  for (const file of files) {
    const patterns = patternsByFile.get(file.relPath);
    if (!patterns) continue;
    const base = file.relPath.replace(/\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/, '');
    if (!patterns.some((re) => re.test(base))) continue;
    entries.add(file.relPath);
  }
  return entries;
}

function htmlScriptEntryFiles(ctx: DetectorContext, files: Set<string>): Set<string> {
  return collectHtmlScriptTargets(ctx.rootDir, files, false);
}

function workflowScriptEntryFiles(ctx: DetectorContext, files: Set<string>): Set<string> {
  const entries = new Set<string>();
  const list = safeReaddir(join(ctx.rootDir, '.github', 'workflows'));
  if (!list) return entries;
  for (const entry of list) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    if (!entry.isFile() || !/\.ya?ml$/i.test(entry.name)) continue;
    const full = join(ctx.rootDir, '.github', 'workflows', entry.name);
    let content = '';
    try {
      content = readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    for (const m of content.matchAll(SCRIPT_RUNNER_RE)) {
      const raw = m[1] ?? '';
      if (!raw || raw.startsWith('-')) continue;
      const target = resolveSpecToFile('', raw, files);
      if (target) entries.add(target);
    }
  }
  return entries;
}

const NEXT_LOADED_PATH_RE = /^(?:src\/)?(?:middleware|proxy|instrumentation|instrumentation-client)\.[cm]?[jt]s$/;

/** Files that a Dockerfile copies to where Next.js loads them by name: the app root or its `src/`. */
function dockerCopiedNextFiles(ctx: DetectorContext, files: Set<string>): string[] {
  return dockerCopies(ctx, files)
    .filter(({ source, destination }) => {
      const app = nearestPackageDeclares(ctx.rootDir, source, 'next');
      if (app === null) return false;
      // The image may mirror the repository, so the app's own directory can prefix the destination.
      const inApp = app.dir && destination.startsWith(`${app.dir}/`) ? destination.slice(app.dir.length + 1) : destination;
      return NEXT_LOADED_PATH_RE.test(inApp);
    })
    .map(({ source }) => source);
}

const entryCache = new WeakMap<DetectorContext, Set<string>>();
const typeEntryCache = new WeakMap<DetectorContext, Set<string>>();
const valueOnlyEntryCache = new WeakMap<DetectorContext, Set<string>>();

/** Files whose type exports (only) are published, e.g. through a types-only wildcard subpath. */
export function typeEntryPointFileSet(ctx: DetectorContext, files: FileEntry[]): Set<string> {
  entryPointFileSet(ctx, files);
  return typeEntryCache.get(ctx) ?? new Set();
}

/**
 * Entry points found only by a runtime convention (framework route/server dirs, plugins, test
 * conventions). A framework or runner loads their values, but nothing outside the repository
 * can import their types, so their type exports still need an in-repo consumer.
 */
export function valueOnlyEntryPointFileSet(ctx: DetectorContext, files: FileEntry[]): Set<string> {
  entryPointFileSet(ctx, files);
  return valueOnlyEntryCache.get(ctx) ?? new Set();
}

export function entryPointFileSet(ctx: DetectorContext, files: FileEntry[]): Set<string> {
  const cached = entryCache.get(ctx);
  if (cached) return cached;
  const fileSet = new Set(files.map((f) => f.relPath));
  const typeEntries = new Set<string>();
  typeEntryCache.set(ctx, typeEntries);
  const entries = new Set<string>([
    ...manifestEntryFiles(ctx, fileSet, typeEntries),
    ...configSetupEntryFiles(files, fileSet),
    ...moduleMapperEntryFiles(files),
    ...htmlScriptEntryFiles(ctx, fileSet),
    ...workflowScriptEntryFiles(ctx, fileSet),
    ...nextConventionFiles(ctx),
    ...dockerCopiedNextFiles(ctx, fileSet),
    ...files.map((f) => f.relPath).filter(isToolLoadedFile),
  ]);
  const valueOnly = new Set<string>();
  for (const file of files) {
    if (entries.has(file.relPath) || isRootEntry(file.relPath)) {
      entries.add(file.relPath);
    } else if (isPluginOrIntegrationFile(file.relPath)
      || isFrameworkEntryPath(file.relPath)
      || isTestConventionEntry(file.relPath)) {
      entries.add(file.relPath);
      valueOnly.add(file.relPath);
    }
  }
  valueOnlyEntryCache.set(ctx, valueOnly);
  entryCache.set(ctx, entries);
  return entries;
}
