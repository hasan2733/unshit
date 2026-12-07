import type { DetectorContext, FileEntry } from '../contracts.js';
import { collectHtmlScriptTargets, posixDirname, resolveSpecToFile } from './dead-exports/utils.js';
import { packageRootDirs } from './path-literals.js';

const PUBLIC_DIR_RE = /(?:^|\/)public\//g;
const SERVICE_WORKER_RE = /(?:^|\/)(?:sw|service-worker)\.[cm]?[jt]s$/i;
const SW_REGISTER_RE = /\bnavigator\s*\.\s*serviceWorker\s*\.\s*register\s*\(\s*(?:new\s+URL\s*\(\s*)?['"`]([^'"`\n]+)['"`]/g;

/** True when the file sits under the `public/` folder directly beside a package.json. */
function isPublicAsset(relPath: string, packageRoots: Set<string>): boolean {
  for (const match of relPath.matchAll(PUBLIC_DIR_RE)) {
    // The text before `public/` is the owning folder; drop the slash the match starts with.
    if (packageRoots.has(relPath.slice(0, match.index))) return true;
  }
  return false;
}

function registeredServiceWorkers(ctx: DetectorContext, fileSet: Set<string>): Set<string> {
  const found = new Set<string>();
  for (const file of [...ctx.files, ...(ctx.usageSources ?? [])]) {
    const dir = posixDirname(file.relPath);
    for (const m of file.content.matchAll(SW_REGISTER_RE)) {
      const spec = m[1];
      if (!spec) continue;
      const target = resolveSpecToFile(dir, spec, fileSet)
        ?? resolveSpecToFile(dir, spec.replace(/\.[cm]?js$/i, ''), fileSet);
      if (target) found.add(target);
    }
  }
  return found;
}

/**
 * Files that run without anything importing them: a script with a shebang line
 * is executed directly, a package's `public/` folder is served by URL, service
 * workers are registered by the browser, and classic `<script src="...">` tags
 * load scripts directly from HTML.
 */
export function standaloneFiles(ctx: DetectorContext): Set<string> {
  const packageRoots = packageRootDirs(ctx);
  const fileSet = new Set(ctx.files.map((f) => f.relPath));
  const registeredSw = registeredServiceWorkers(ctx, fileSet);
  const htmlScripts = collectHtmlScriptTargets(ctx.rootDir, fileSet, true);
  const standalone = (file: FileEntry): boolean =>
    file.content.startsWith('#!')
    || isPublicAsset(file.relPath, packageRoots)
    || SERVICE_WORKER_RE.test(file.relPath)
    || registeredSw.has(file.relPath)
    || htmlScripts.has(file.relPath);
  return new Set(ctx.files.filter(standalone).map((file) => file.relPath));
}
