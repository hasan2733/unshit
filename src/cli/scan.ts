import type { Finding, Severity } from '../contracts.js';
import { EXIT_INCOMPLETE, SEV_RANK, getOpt, type CommandContext } from './shared.js';
import { getStructureVerdict } from './structure.js';

export interface ScanFilter {
  /** Exact rule ids, or a family prefix ending in `/` (for example `ts/`). */
  rules: string[];
  severities: Severity[];
  top?: number;
}

/** Collects every value of a repeatable, comma-separable option such as `--rule a,b --rule c`. */
function listOpt(args: string[], name: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== name) continue;
    const value = args[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${name} needs a value.`);
    out.push(...value.split(',').map((v) => v.trim()).filter(Boolean));
  }
  return out;
}

/** Parses `--rule`, `--severity` and `--top`; throws a message for invalid input. */
export function parseScanFilter(rest: string[]): ScanFilter | undefined {
  const rules = listOpt(rest, '--rule');
  const severities = listOpt(rest, '--severity');
  for (const s of severities) {
    if (s !== 'error' && s !== 'warn' && s !== 'info') throw new Error(`Invalid --severity: ${s}. Expected error|warn|info.`);
  }
  const topRaw = getOpt(rest, '--top');
  let top: number | undefined;
  if (rest.includes('--top')) {
    top = topRaw !== undefined && /^\d+$/.test(topRaw) ? Number(topRaw) : NaN;
    if (!Number.isInteger(top) || top < 1) throw new Error(`Invalid --top: ${topRaw ?? ''}. Expected a positive integer.`);
  }
  if (rules.length === 0 && severities.length === 0 && top === undefined) return undefined;
  return { rules, severities: severities as Severity[], top };
}

/** Applies the filter. With `--top`, the most severe findings come first (stable within a severity). */
export function applyScanFilter(findings: Finding[], filter: ScanFilter): Finding[] {
  let out = findings.filter((f) => {
    if (filter.rules.length > 0
      && !filter.rules.some((r) => (r.endsWith('/') ? f.ruleId.startsWith(r) : f.ruleId === r))) return false;
    if (filter.severities.length > 0 && !filter.severities.includes(f.severity)) return false;
    return true;
  });
  if (filter.top !== undefined) {
    out = out
      .map((f, i) => ({ f, i }))
      .sort((a, b) => SEV_RANK[b.f.severity] - SEV_RANK[a.f.severity] || a.i - b.i)
      .map(({ f }) => f)
      .slice(0, filter.top);
  }
  return out;
}

export async function runScanCommand({ rest, scan, score, format }: CommandContext): Promise<number> {
  const { formatScanOutput } = await import('../core/reporters.js');
  const filter = parseScanFilter(rest);
  const shown = filter ? applyScanFilter(scan.findings, filter) : scan.findings;
  console.log(formatScanOutput(shown, score, format, filter ? { total: scan.findings.length } : undefined));
  if (format === 'human') {
    const sv = await getStructureVerdict(scan);
    console.log(`Structure: ${sv.verdict} (${sv.archetype} · ${sv.layout} · ${Math.round(sv.graph.resolvedRatio * 100)}% imports resolved)`);
  }
  const failOn = getOpt(rest, '--fail-on') as Severity | undefined;
  if (failOn && SEV_RANK[failOn]) {
    const minRank = SEV_RANK[failOn];
    if (shown.some((f) => SEV_RANK[f.severity] >= minRank)) return 1;
  }
  return score.incomplete ? EXIT_INCOMPLETE : 0;
}
