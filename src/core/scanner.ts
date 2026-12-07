import type { Detector, DetectorContext, FileEntry, Finding, NotAnalyzed, PluginFailure, UnshitConfig } from '../contracts.js';
import { BUILTIN_DETECTORS } from '../detectors/index.js';
import { collectWorkspace, createSourceFileForEntry } from '../walker.js';
import { FindingCache, entryKey, isCacheableDetector } from './cache.js';
import { isWaived } from './finding-utils.js';
import { runPlugins } from './plugin-runner.js';


const DEEP_UNUSED_RULES = new Set(['ts/unused-export', 'ts/unused-type-export']);

async function applyDeepUnusedExports(
  raw: Finding[],
  syntacticUnused: Detector[],
  rootDir: string,
  config: UnshitConfig,
  files: FileEntry[],
  manifests?: string[],
): Promise<string | undefined> {
  const ctx: DetectorContext = { rootDir, config, files, manifests };
  try {
    const { detectDeepUnusedExports } = await import('./deep/unused-exports.js');
    const deep = await detectDeepUnusedExports(rootDir, config, files, manifests);
    for (let i = raw.length - 1; i >= 0; i--) {
      const f = raw[i]!;
      if (DEEP_UNUSED_RULES.has(f.ruleId) && deep.analyzedFiles.has(f.file)) raw.splice(i, 1);
    }
    raw.push(...deep.findings);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    for (const detector of syntacticUnused) raw.push(...detector.detect(ctx));
    return msg;
  }
}
export { findingFingerprint, isWaived } from './finding-utils.js';

export interface ScanResult {
  rootDir: string;
  config: UnshitConfig;
  files: FileEntry[];
  manifests?: string[];
  /** Files no rule reports on whose imports still count as usage, e.g. .vue script blocks. */
  usageSources?: FileEntry[];
  /** Symlinks the walk met and did not follow. */
  links?: string[];
  findings: Finding[];
  detectors: Detector[];
  /** Present only when a plugin failed, which makes the result incomplete. */
  pluginFailures?: PluginFailure[];
  /** Files a rule could not analyze, for example because parsing threw. Other files were still scanned. */
  notAnalyzed: NotAnalyzed[];
  /** Requested deep analysis was unavailable; syntactic findings may still be present. */
  deepFailure?: string;
}

export interface ScanOptions {
  noCache?: boolean;
  deep?: boolean;
  onlyFiles?: Set<string>;
  allowPlugins?: boolean;
}

function splitDetectors(detectors: Detector[]): { cacheable: Detector[]; crossFile: Detector[] } {
  const cacheable: Detector[] = [];
  const crossFile: Detector[] = [];
  for (const detector of detectors) {
    (isCacheableDetector(detector) ? cacheable : crossFile).push(detector);
  }
  return { cacheable, crossFile };
}

function runPerFileDetectors(
  files: FileEntry[],
  manifests: string[] | undefined,
  rootDir: string,
  config: UnshitConfig,
  cacheable: Detector[],
  cache: FindingCache,
  notAnalyzed: NotAnalyzed[],
): Finding[] {
  const raw: Finding[] = [];
  const ruleIds = cacheable.map((d) => d.id);
  for (const file of files) {
    const key = entryKey(file.content, file.relPath, 'scan', ruleIds);
    const cached = cache.get(key, file.relPath);
    if (cached) {
      raw.push(...cached);
      continue;
    }
    if (cacheable.length === 0) {
      cache.set(key, []);
      continue;
    }
    let parsed: ReturnType<typeof createSourceFileForEntry>;
    try {
      parsed = createSourceFileForEntry(file);
      if (parsed) file.sourceFile = parsed;
      const ctx: DetectorContext = { rootDir, config, files: [file], manifests };
      const fileFindings: Finding[] = [];
      for (const detector of cacheable) fileFindings.push(...detector.detect(ctx));
      cache.set(key, fileFindings);
      raw.push(...fileFindings);
    } catch (err) {
      notAnalyzed.push({ source: file.relPath, reason: err instanceof Error ? err.message : String(err) });
    } finally {
      if (parsed) file.sourceFile = undefined;
    }
  }
  return raw;
}

async function runCrossFileDetectors(
  raw: Finding[],
  files: FileEntry[],
  manifests: string[] | undefined,
  rootDir: string,
  config: UnshitConfig,
  crossFile: Detector[],
  options: ScanOptions,
  usageSources?: FileEntry[],
): Promise<string | undefined> {
  if (options.onlyFiles) return;
  let syntacticUnused: Detector[] = [];
  let crossFileRun = crossFile;
  if (options.deep) {
    syntacticUnused = crossFile.filter((d) => DEEP_UNUSED_RULES.has(d.id));
    crossFileRun = crossFile.filter((d) => !DEEP_UNUSED_RULES.has(d.id));
  }

  if (crossFileRun.length === 0 && !options.deep) return;

  const crossFileFindings: Finding[] = [];
  if (crossFileRun.length > 0) {
    const ctx: DetectorContext = { rootDir, config, files, manifests, usageSources };
    for (const detector of crossFileRun) crossFileFindings.push(...detector.detect(ctx));
  }
  const deepFailure = options.deep
    ? await applyDeepUnusedExports(crossFileFindings, syntacticUnused, rootDir, config, files, manifests)
    : undefined;
  raw.push(...crossFileFindings);
  return deepFailure;
}

function dedupeAndSort(raw: Finding[], fileMap: Map<string, FileEntry>): Finding[] {
  const seen = new Set<string>();
  const findings: Finding[] = [];
  for (const f of raw) {
    const file = fileMap.get(f.file);
    if (file && isWaived(file.lines, f)) continue;
    const key = `${f.ruleId}|${f.file}|${f.span.line}|${f.span.column}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push(f);
  }
  findings.sort((a, b) =>
    a.file.localeCompare(b.file)
    || a.span.line - b.span.line
    || a.span.column - b.span.column
    || a.ruleId.localeCompare(b.ruleId),
  );
  return findings;
}

/**
 * Runs all enabled detectors read-only and returns deterministically sorted findings.
 */
export async function runScan(
  rootDir: string,
  config: UnshitConfig,
  extraDetectors: Detector[] = [],
  options: ScanOptions = {},
): Promise<ScanResult> {
  const { files, manifests, usageSources, links } = await collectWorkspace(rootDir, config, {
    lazyAst: true,
    onlyFiles: options.onlyFiles,
  });
  const disabled = new Set(config.disabledRules);
  const detectors = [...BUILTIN_DETECTORS, ...extraDetectors].filter((d) => !disabled.has(d.id));
  const fileMap = new Map(files.map((f) => [f.relPath, f]));
  const { cacheable, crossFile } = splitDetectors(detectors);

  const cache = new FindingCache(rootDir, config, { noCache: options.noCache });
  const notAnalyzed: NotAnalyzed[] = [];
  const raw = runPerFileDetectors(files, manifests, rootDir, config, cacheable, cache, notAnalyzed);
  // A file a rule could not analyze stays out of the cross-file rules too, so one pathological file cannot take them down.
  const skipped = new Set(notAnalyzed.map((p) => p.source));
  const analyzable = skipped.size === 0 ? files : files.filter((f) => !skipped.has(f.relPath));
  const deepFailure = await runCrossFileDetectors(raw, analyzable, manifests, rootDir, config, crossFile, options, usageSources);
  let pluginFailures: PluginFailure[] = [];
  if (options.allowPlugins) {
    const plugins = await runPlugins(rootDir, config, files);
    raw.push(...plugins.findings);
    pluginFailures = plugins.failures;
  }
  cache.flush();

  const findings = dedupeAndSort(raw, fileMap);
  return {
    rootDir, config, files, manifests, usageSources, links, findings, detectors, notAnalyzed,
    ...(pluginFailures.length > 0 ? { pluginFailures } : {}),
    ...(deepFailure !== undefined ? { deepFailure } : {}),
  };
}
