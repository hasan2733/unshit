import type { OutputFormat } from './core/reporters.js';
import { getFlag, getOpt, getTargetPath, type CommandContext, type GuardScope } from './cli/shared.js';

type EarlyHandler = (rest: string[]) => Promise<number> | number;
type ScanHandler = (ctx: CommandContext) => Promise<number> | number;

// Dispatch tables: a new command is one entry here plus its handler module.
// Each handler is loaded lazily, so `hook` pulls in no scan/fix code.
const EARLY_HANDLERS: Record<string, EarlyHandler> = {
  mcp: async () => (await import('./mcp/server.js')).runMcpServer(),
  hook: async (rest) => (await import('./core/hook.js')).runHook(rest),
  init: async (rest) => (await import('./core/init.js')).runInit(getTargetPath(rest), {
    force: getFlag(rest, '--force'),
    auto: getFlag(rest, '--auto'),
    hook: getFlag(rest, '--no-hook') ? false : true,
  }),
  note: async (rest) => (await import('./cli/notes.js')).runNoteCommand(rest),
  notes: async (rest) => (await import('./cli/notes.js')).runNotesCommand(rest),
  skills: async (rest) => (await import('./cli/skills.js')).runSkillsCommand(rest),
  help: () => printHelp(),
  '--help': () => printHelp(),
  '-h': () => printHelp(),
};

const SCAN_HANDLERS: Record<string, ScanHandler> = {
  context: async (ctx) => (await import('./cli/context.js')).runContextCommand(ctx),
  scan: async (ctx) => (await import('./cli/scan.js')).runScanCommand(ctx),
  score: async (ctx) => (await import('./cli/score.js')).runScoreCommand(ctx),
  hotspots: async (ctx) => (await import('./cli/hotspots.js')).runHotspotsCommand(ctx),
  structure: async (ctx) => (await import('./cli/structure.js')).runStructureCommand(ctx),
  pin: async (ctx) => (await import('./cli/guard.js')).runPinCommand(ctx),
  guard: async (ctx) => (await import('./cli/guard.js')).runGuardCommand(ctx),
  fix: async (ctx) => (await import('./cli/fix.js')).runFixDispatch(ctx),
  pr: async (ctx) => (await import('./cli/pr.js')).runPrCommand(ctx),
  standards: async (ctx) => (await import('./cli/standards.js')).runStandardsCommand(ctx),
};

const FIX_FLAGS = new Set(['--apply', '--delete-files', '--ai', '--swarm', '--allow-verify', '--abort', '--no-cache', '--allow-plugins', '--json']);
const FIX_VALUE_FLAGS = new Set(['--runner', '--model', '--concurrency', '--max-files', '--max-diff-lines', '--format']);

const VALID_COMMANDS = new Set([...Object.keys(EARLY_HANDLERS), ...Object.keys(SCAN_HANDLERS)]);
const VALID_FORMATS = new Set<OutputFormat>(['human', 'json', 'sarif', 'markdown']);

function printHelp(): number {
  console.log([
    'unshit <command> [path] [options]',
    '',
    'Commands:',
    '  scan [path]    Read-only AST/CSS/clone/slop scan (--format human|json|sarif|markdown, --fail-on error|warn|info, --rule <id|family/>[,..], --severity error|warn|info[,..], --top <n> (most severe first), --deep, --no-cache, --allow-plugins)',
    '  score [path]   Compute 0-100 codebase health score (--strict for an absolute finding penalty, --no-cache)',
    '  hotspots [path] Rank files by churn and finding density (--since 90.days, --top 10, --json, --no-cache)',
    '  structure [path] Diagnose project directory/module health (archetype, layout, cycles, boundary leaks, verdict, --fail-on error|warn|info, --no-cache)',
    '  pin [path]     Capture unshit.baseline.json characterization snapshot (--no-cache)',
    '  guard [path]   Fail CI/pre-commit on regressions (--changed [--base <ref>] for diff-only PRs, --lines for changed-line scope, --fast to scan only the changed files and skip cross-file rules, --no-cache)',
    '  pr [path]      PR review: report findings introduced on branch changes vs base (--base <ref>, --format human|markdown|json)',
    '  standards [path] Experimental: per-language rule status (measured, advisory, not-assessed) with standard references (--format human|json)',
    '  fix [path]     Dry-run by default; --apply edits files in place (never deletes files); --delete-files also removes unused files, git repos only (+ --ai for OpenCode/Claude; --swarm for parallel worktree AI fixer; --swarm --allow-verify to permit configured verifyCommand; --abort to clean stale worktrees, --no-cache)',
    '  init [path]    Bootstrap config, baseline, and Claude Code PreToolUse hook (--force to overwrite, --auto to detect & validate unconfigured extensions, --no-hook to skip hook install)',
    '  hook [file]    Live AI Guardrail Hook (--stdin for Claude Code PreToolUse, exits 2 on slop, --no-cache, --record-activity, --allow-plugins)',
    '  note <rule> "text"  Record a local false-positive / improvement / scope-gap note (--kind, --file) in .unshit/feedback.jsonl',
    '  notes [path]   Summarize recorded notes (--json, --report to preview GitHub issue, --submit [--yes] to open on elbayoumi/unshit, --enable-auto|--disable-auto)',
    '  skills [path]  Audit & detox AI skills/roles (.agents/skills, .claude/skills, .claude/agents, AGENTS.md, opencode.json; --fix [--apply], --format human|json|markdown, --fail-on error|warn|info)',
    '  mcp            Start stdio MCP server (unshit_scan, unshit_score, unshit_guard)',
  ].join('\n'));
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const cmd = argv[0] ?? 'help';
  const rest = argv.slice(1);

  if (!VALID_COMMANDS.has(cmd)) {
    console.error(`Unknown command: ${cmd}. Run \`unshit help\`.`);
    return 2;
  }
  // Validate --strict before any early handler runs, so commands such as
  // `help`, `init` and `skills` cannot silently accept an option they ignore.
  const strictScore = getFlag(rest, '--strict');
  if (strictScore && cmd !== 'score') {
    console.error('--strict is only supported by `unshit score`.');
    return 2;
  }
  // Help never runs a command: `unshit fix --help` must not touch the working tree.
  if (cmd !== 'help' && (getFlag(rest, '--help') || getFlag(rest, '-h'))) return printHelp();
  if (cmd === 'fix') {
    const unknown = rest.filter((a, i) => a.startsWith('-') && !FIX_FLAGS.has(a) && !FIX_VALUE_FLAGS.has(rest[i - 1] ?? ''));
    if (unknown.length > 0) {
      console.error(`unshit fix: unknown option ${unknown.join(', ')}. Run \`unshit fix --help\`.`);
      return 2;
    }
  }
  const early = EARLY_HANDLERS[cmd];
  if (early) return early(rest);

  if ((cmd === 'scan' || cmd === 'structure') && getFlag(rest, '--fail-on')) {
    const threshold = getOpt(rest, '--fail-on');
    if (threshold !== 'error' && threshold !== 'warn' && threshold !== 'info') {
      console.error('Invalid --fail-on: expected error|warn|info.');
      return 2;
    }
  }

  if (cmd === 'scan') {
    try {
      (await import('./cli/scan.js')).parseScanFilter(rest);
    } catch (err) {
      console.error(`unshit scan: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  const rawFormat = getOpt(rest, '--format') ?? (getFlag(rest, '--json') ? 'json' : 'human');
  if (!VALID_FORMATS.has(rawFormat as OutputFormat)) {
    console.error(`Invalid --format: ${rawFormat}. Expected human|json|sarif|markdown.`);
    return 2;
  }
  const format = rawFormat as OutputFormat;
  const noCache = getFlag(rest, '--no-cache');
  // Reject a file target before any command work, so `guard --changed` reports the
  // same clear message instead of failing later while preparing its scope.
  const targetPath = getTargetPath(rest);
  const { stat } = await import('node:fs/promises');
  const targetStat = await stat(targetPath).catch(() => undefined);
  if (targetStat && !targetStat.isDirectory()) {
    console.error(`unshit ${cmd}: path must be a directory, got a file: ${targetPath}`);
    return 2;
  }
  let guardScope: GuardScope | undefined;
  if (cmd === 'guard') {
    const { parseGuardOptions, prepareGuardScope } = await import('./cli/guard.js');
    let options: ReturnType<typeof parseGuardOptions>;
    try {
      options = parseGuardOptions(rest);
    } catch (err) {
      console.error('unshit guard: ' + (err instanceof Error ? err.message : String(err)));
      return 2;
    }
    try {
      guardScope = await prepareGuardScope(options);
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      return 3;
    }
  }
  const targetDir = guardScope?.targetDir ?? targetPath;
  const { loadConfig } = await import('./config.js');
  const config = await loadConfig(targetDir);

  if (cmd === 'fix' && getFlag(rest, '--abort')) return (await import('./cli/fix.js')).runAbortCommand(targetDir);

  const deep = cmd === 'scan' && getFlag(rest, '--deep');
  const allowPlugins = getFlag(rest, '--allow-plugins');
  // The scan stays whole unless --fast: cross-file rules need every file.
  const onlyFiles = guardScope?.fast ? guardScope.changedFiles : undefined;
  const { runScan } = await import('./core/scanner.js');
  const scan = await runScan(targetDir, config, [], { noCache, deep, onlyFiles, allowPlugins });
  const { computeScore } = await import('./core/scorer.js');
  const score = computeScore(scan.files, scan.findings, {
    strict: strictScore,
    pluginFailures: scan.pluginFailures,
    notAnalyzed: scan.notAnalyzed,
    deepFailure: scan.deepFailure,
  });

  const handler = SCAN_HANDLERS[cmd]!;
  for (const p of scan.notAnalyzed) console.error(`unshit: not analyzed ${p.source}: ${p.reason}`);
  if (scan.deepFailure !== undefined) console.error(`unshit: --deep unavailable, fell back to syntactic unused-export scan (${scan.deepFailure})`);
  const exitCode = await handler({ rest, targetDir, config, scan, score, format, guardScope });
  if (format === 'human' && !noCache) {
    const { checkFeedbackPrompt, setAutoNotesEnabled, shouldSuggestEnableAutoNotes } = await import('./core/feedback.js');
    if (await shouldSuggestEnableAutoNotes(targetDir).catch(() => false)) {
      if (process.stdin.isTTY && process.stdout.isTTY) {
        const { createInterface } = await import('node:readline/promises');
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        try {
          const answer = await rl.question('Enable automatic local tool-note recording in .unshit/feedback.jsonl? (off by default) [y/N] ');
          await setAutoNotesEnabled(targetDir, /^y(?:es)?$/i.test(answer.trim())).catch(() => {});
        } finally {
          rl.close();
        }
      } else {
        console.error(
          'unshit: Automatic local tool-note recording is off by default. Run `unshit notes --enable-auto` to turn it on.',
        );
      }
    }
    const prompt = await checkFeedbackPrompt(targetDir).catch(() => ({ suggest: false, unreportedCount: 0 }));
    if (prompt.suggest) {
      console.error(
        `unshit: ${prompt.unreportedCount} local tool note(s) recorded in .unshit/feedback.jsonl. Run \`unshit notes --report\` to preview & optionally submit a GitHub issue to elbayoumi/unshit.`,
      );
    }
  }
  return exitCode;
}
