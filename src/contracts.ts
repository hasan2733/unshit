import type ts from 'typescript';

export type Severity = 'error' | 'warn' | 'info';
export type DetectorTier = 'structural' | 'heuristic';
export type Fixability = 'safe' | 'unsafe' | 'ai' | 'manual';
export type Category = 'css' | 'types' | 'i18n' | 'architecture' | 'slop' | 'duplication' | 'dead-code' | 'performance';

export type Result<T, E = string> =
  | { ok: true; value: T }
  | { ok: false; error: E };

export interface Span {
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  startOffset?: number;
  endOffset?: number;
}

export interface Finding {
  ruleId: string;
  category: Category;
  tier: DetectorTier;
  severity: Severity;
  fixability: Fixability;
  confidence: number;
  file: string;
  span: Span;
  message: string;
  evidence: string;
}

export interface TextEdit {
  startOffset: number;
  endOffset: number;
  replacement: string;
}

export interface Patch {
  file: string;
  ruleId: string;
  description: string;
  edits: TextEdit[];
}

export interface FileEntry {
  absPath: string;
  relPath: string;
  ext: string;
  content: string;
  lines: string[];
  sourceFile?: ts.SourceFile;
}

export interface LayerRule {
  name: string;
  include: string[];
  allowImportsFrom: string[];
}

export interface StructureConfig {
  featureContainers?: string[];
  allow?: string[];
  tangleMinFiles?: number;
}

export interface PluginConfig {
  name: string;
  command: string;
  args?: string[];
  extensions?: string[];
  timeoutMs?: number;
  enabled?: boolean;
}

export interface UnshitConfig {
  include: string[];
  exclude: string[];
  disabledRules: string[];
  godFileMaxLines: number;
  godFileMaxHooks: number;
  complexityMax: number;
  cloneMinTokens: number;
  /** Read `<style>` blocks in `.vue`/`.svelte`/`.astro` as stylesheets in `css/design-drift`. Off by default. */
  scanComponentStyles: boolean;
  aiRunner: 'opencode' | 'claude';
  aiModel?: string;
  verifyCommand?: string;
  layers?: LayerRule[];
  unassignedLayer?: 'ignore' | 'warn';
  structure?: StructureConfig;
  plugins?: PluginConfig[];
  /**
   * Custom properties the project does not define in its own stylesheets
   * because they are set at runtime (theme values injected from server
   * settings, for example). `css/undefined-token` never reports these.
   */
  runtimeTokens?: string[];
}

export interface DetectorContext {
  rootDir: string;
  config: UnshitConfig;
  files: FileEntry[];
  manifests?: string[];
  /**
   * Files no rule reports on whose imports still show a package is used:
   * compiled bundles and .vue/.svelte/.astro components outside `include`
   * (their `sourceFile` holds only the script blocks).
   */
  usageSources?: FileEntry[];
}

export interface Detector {
  id: string;
  category: Category;
  tier: DetectorTier;
  severity: Severity;
  description: string;
  scope?: 'file' | 'project';
  detect(ctx: DetectorContext): Finding[];
  fix?(file: FileEntry, finding: Finding): Patch | null;
}

/** A configured plugin that ran and did not return a usable result. */
export interface PluginFailure {
  plugin: string;
  error: string;
}

export interface NotAnalyzed {
  source: string;
  reason: string;
}

export interface ScoreBreakdown {
  score: number;
  /** null when the result is incomplete: no grade is given for checks that did not run. */
  grade: 'A' | 'B' | 'C' | 'D' | 'F' | null;
  /** Present only when a check did not run. `score` then covers the checks that did. */
  incomplete?: true;
  pluginFailures?: PluginFailure[];
  notAnalyzed?: NotAnalyzed[];
  deepFailure?: string;
  /** Legacy flag, no longer emitted: the absolute penalty always applies. */
  strict?: boolean;
  /** Points removed for finding volume, on top of the density penalty. */
  absolutePenalty?: number;
  totalFiles: number;
  totalLines: number;
  totalFindings: number;
  byCategory: Record<Category, number>;
  bySeverity: Record<Severity, number>;
}

export interface BaselineSnapshot {
  version: 1;
  createdAt: string;
  rootDir: string;
  score: ScoreBreakdown;
  fingerprints: string[];
  fileHashes: Record<string, string>;
}
