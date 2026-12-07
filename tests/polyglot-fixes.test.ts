import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_CONFIG } from '../src/config.js';
import type { DetectorContext, FileEntry, Finding } from '../src/contracts.js';
import { maskCommentsAndStrings } from '../src/core/polyglot-lex.js';
import { pythonBareExceptDetector, rustNoUnwrapDetector } from '../src/detectors/polyglot.js';

function makeFile(relPath: string, ext: string, content: string): FileEntry {
  return {
    absPath: `/tmp/${relPath}`,
    relPath,
    ext,
    content,
    lines: content.split(/\r?\n/),
  };
}

function runRust(relPath: string, content: string): Finding[] {
  const ctx: DetectorContext = {
    rootDir: '/tmp',
    config: { ...DEFAULT_CONFIG },
    files: [makeFile(relPath, '.rs', content)],
  };
  return rustNoUnwrapDetector.detect(ctx);
}

function runPython(relPath: string, content: string): Finding[] {
  const ctx: DetectorContext = {
    rootDir: '/tmp',
    config: { ...DEFAULT_CONFIG },
    files: [makeFile(relPath, '.py', content)],
  };
  return pythonBareExceptDetector.detect(ctx);
}

test('#50: rust/no-unwrap skips compound cfg attributes with positive test predicate', () => {
  const content = [
    '#[cfg(all(test, unix))]',
    'mod unix_tests {',
    '  fn t1() { x.unwrap(); }',
    '}',
    '#[cfg(any(test, feature = "bench"))]',
    'fn bench_or_test() {',
    '  y.unwrap();',
    '}',
    '#[cfg(all(unix, any(test, windows)))]',
    'mod nested_tests {',
    '  fn t2() { z.unwrap(); }',
    '}',
    'pub fn prod() { ok.unwrap(); }',
    '',
  ].join('\n');

  const findings = runRust('src/lib.rs', content);
  assert.equal(findings.length, 1);
  assert.equal(findings[0]?.span.line, 13);
});

test('#50: rust/no-unwrap does NOT skip cfg(not(test)), cfg_attr(test, ...), or cfg(test_utils)', () => {
  const content = [
    '#[cfg(not(test))]',
    'pub fn prod_only() { a.unwrap(); }',
    '#[cfg(all(not(test), unix))]',
    'pub fn unix_prod() { b.unwrap(); }',
    '#[cfg_attr(test, allow(dead_code))]',
    'pub fn attr_prod() { c.unwrap(); }',
    '#[cfg(test_utils)]',
    'pub fn utils_prod() { d.unwrap(); }',
    '',
  ].join('\n');

  const findings = runRust('src/lib.rs', content);
  assert.deepEqual(
    findings.map((f) => f.span.line),
    [2, 4, 6, 8],
  );
});

test('#48: python/no-bare-except reports column of `except`, not column 1', () => {
  const content = [
    'try:',
    '    pass',
    'except:',
    '    pass',
    '',
    'def run():',
    '    try:',
    '        pass',
    '    except:',
    '        pass',
    '    if True:',
    '        try:',
    '            pass',
    '        except :',
    '            pass',
    '',
  ].join('\n');

  const findings = runPython('src/worker.py', content);
  assert.equal(findings.length, 3);
  assert.deepEqual(findings[0]?.span, { line: 3, column: 1 });
  assert.deepEqual(findings[1]?.span, { line: 9, column: 5 });
  assert.deepEqual(findings[2]?.span, { line: 14, column: 9 });
});

test('#47: src/bin/*.rs is scanned as production code while bin/ and examples/ remain excluded', () => {
  const code = 'pub fn main() { let _ = val.unwrap(); }\n';

  assert.equal(runRust('src/bin/server.rs', code).length, 1);
  assert.equal(runRust('crates/api/src/bin/worker.rs', code).length, 1);
  assert.equal(runRust('src/bin/server_test.rs', code).length, 0);
  assert.equal(runRust('bin/script.rs', code).length, 0);
  assert.equal(runRust('examples/demo.rs', code).length, 0);
  assert.equal(runRust('benches/perf.rs', code).length, 0);
});

test('#46: Rust multi-line quoted strings and raw strings with # / br / cr prefixes are masked', () => {
  const content = [
    'pub fn strings() {',
    '  let multi = "line 1',
    '    fake.unwrap()',
    '    line 3";',
    '  let raw0 = r"ends with \\"; let real0 = a.unwrap();',
    '  let raw1 = r#"inner "quote" and fake.unwrap()"#;',
    '  let raw2 = r##"multi',
    '    "# not closed yet',
    '    fake.unwrap()',
    '  "##;',
    '  let braw0 = br"fake.unwrap()";',
    '  let braw1 = br#"multi',
    '    fake.unwrap()',
    '  "#;',
    '  let craw0 = cr"fake.unwrap()";',
    '  let craw1 = cr#"fake.unwrap()"#;',
    '  let r#type = real1.unwrap();',
    '}',
    '',
  ].join('\n');

  const findings = runRust('src/lib.rs', content);
  assert.deepEqual(
    findings.map((f) => f.span.line),
    [5, 17],
  );
});

test('#46: Dart and Python lexing remains intact for raw and triple-quoted strings', () => {
  const dart = 'var a = r"hello\\"; var b = x.print();\nvar c = """line1\nprint(1)\n""";\n';
  const maskedDart = maskCommentsAndStrings('dart', dart);
  assert.ok(maskedDart.includes('x.print()'));
  assert.ok(!maskedDart.includes('print(1)'));

  const py = "a = r'''backslash\\'''\nexcept:\n    pass\n";
  const maskedPy = maskCommentsAndStrings('python', py);
  assert.ok(maskedPy.includes('except:'));
});
