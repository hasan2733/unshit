import type { Detector, DetectorContext, FileEntry, Finding, UnshitConfig } from '../contracts.js';
import { BUILTIN_DETECTORS } from '../detectors/index.js';
import { collectWorkspace, createSourceFileForEntry } from '../walker.js';
import { FindingCache, hashContent, isCacheableDetector } from './cache.js';
import { isWaived } from './finding-utils.js';
import { runPluginsDetailed } from './plugin-runner.js';


const DEEP_UNUSED_RULES = new Set(['ts/unused-export', 'ts/unused-type-export']);

async function applyDeepUnusedExports(
  raw: Finding[],
  syntacticUnused: Detector[],
  rootDir: string,
  config: UnshitConfig,
  files: FileEntry[],
  manifests?: string[],
): Promise<void> {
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
    console.error(`unshit: --deep unavailable, falling back to syntactic unused-export scan (${msg})`);
    for (const detector of syntacticUnused) raw.push(...detector.detect(ctx));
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
  /** Files a rule could not analyze, for example because parsing or a rule threw. Other files were still scanned. */
  notAnalyzed: ScanProblem[];
  /** Plugins or cross-file rules that failed. Any entry makes the result incomplete. */
  failures: ScanProblem[];
}

export interface ScanProblem {
  source: string;
  reason: string;
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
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
  notAnalyzed: ScanProblem[],
): Finding[] {
  const raw: Finding[] = [];
  for (const file of files) {
    const contentHash = hashContent(file.content);
    const cached = cache.get(contentHash, file.relPath);
    if (cached) {
      raw.push(...cached);
      continue;
    }
    if (cacheable.length === 0) {
      cache.set(contentHash, []);
      continue;
    }
    let parsed: ReturnType<typeof createSourceFileForEntry>;
    try {
      parsed = createSourceFileForEntry(file);
      if (parsed) file.sourceFile = parsed;
      const ctx: DetectorContext = { rootDir, config, files: [file], manifests };
      const fileFindings: Finding[] = [];
      for (const detector of cacheable) fileFindings.push(...detector.detect(ctx));
      cache.set(contentHash, fileFindings);
      raw.push(...fileFindings);
    } catch (err) {
      notAnalyzed.push({ source: file.relPath, reason: reasonOf(err) });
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
  failures: ScanProblem[],
  usageSources?: FileEntry[],
): Promise<void> {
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
    for (const detector of crossFileRun) {
      try {
        crossFileFindings.push(...detector.detect(ctx));
      } catch (err) {
        failures.push({ source: detector.id, reason: reasonOf(err) });
      }
    }
  }
  if (options.deep) {
    await applyDeepUnusedExports(crossFileFindings, syntacticUnused, rootDir, config, files, manifests);
  }
  raw.push(...crossFileFindings);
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
  const notAnalyzed: ScanProblem[] = [];
  const failures: ScanProblem[] = [];
  const raw = runPerFileDetectors(files, manifests, rootDir, config, cacheable, cache, notAnalyzed);
  // A file a rule could not analyze stays out of the cross-file rules too, so one pathological file cannot take them down.
  const skipped = new Set(notAnalyzed.map((p) => p.source));
  const analyzable = skipped.size === 0 ? files : files.filter((f) => !skipped.has(f.relPath));
  await runCrossFileDetectors(raw, analyzable, manifests, rootDir, config, crossFile, options, failures, usageSources);
  if (options.allowPlugins) {
    const plugins = await runPluginsDetailed(rootDir, config, files);
    raw.push(...plugins.findings);
    for (const e of plugins.errors) failures.push({ source: `plugin:${e.plugin}`, reason: e.error });
  }
  cache.flush();

  const findings = dedupeAndSort(raw, fileMap);
  return { rootDir, config, files, manifests, usageSources, links, findings, detectors, notAnalyzed, failures };
}
