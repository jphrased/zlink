// Read-only architecture checks. Existing mixed-layer core modules remain compatible;
// new domain modules may not reach known outbound adapters or presentation helpers.
import ts from 'typescript';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const CORE = 'packages/telemetry-core/';
const SRC = CORE + 'src/';
const VIEWER_TREE = 'beaef3f03c1931b95429c9ce4a587a4d655b8011';
const outbound = /^(?:llm|fixtures|simScript|viewer|index)(?:\.[^/]+)?$|^cockpit\//;
const imports = (file, source) => {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found = [];
  const add = (node, spec) => found.push({ spec: spec && ts.isStringLiteralLike(spec) ? spec.text : null, line: ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1 });
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) add(node, node.moduleSpecifier);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node, node.argument.literal);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(node, node.moduleReference.expression);
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      add(node, node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return found;
};

export function checkSource(file, source) {
  if (!file.startsWith(SRC)) return [];
  const violations = [];
  for (const { spec, line } of imports(file, source)) {
    const target = spec?.startsWith('.') ? posix.normalize(posix.join(posix.dirname(file), spec)) : null;
    if (!target || !(target.startsWith(SRC) || target.startsWith(CORE + 'shared/'))) {
      violations.push(`${file}:${line}: core dependency must remain inside core/src or core/shared: ${spec ?? '(dynamic expression)'}`);
    } else if (file.startsWith(SRC + 'domain/') && outbound.test(target.slice(SRC.length))) {
      violations.push(`${file}:${line}: domain may not depend on adapters, simulation, presentation or mixed barrel: ${spec}`);
    }
  }
  return violations;
}

export function checkViewer(expected, actual, dirty) {
  return [
    ...(expected === actual ? [] : ['shared/viewer committed tree differs from protected baseline']),
    ...(!dirty.trim() ? [] : ['shared/viewer has staged, modified or untracked files: ' + dirty.trim()]),
  ];
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(posix.join(dir, e.name)) : /\.[cm]?tsx?$/.test(e.name) ? [posix.join(dir, e.name)] : []);
}
function main() {
  const sources = [ ...walk('src'), ...walk('desktop/src'), ...walk(SRC), 'App.tsx' ];
  const graph = sources.map(file => ({ file, imports: imports(file, readFileSync(file, 'utf8')) }));
  const violations = sources.flatMap(file => checkSource(file, readFileSync(file, 'utf8')));
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  violations.push(...checkViewer(VIEWER_TREE, git('rev-parse', 'HEAD:shared/viewer'), git('status', '--porcelain', '--untracked-files=all', '--', 'shared/viewer')));
  if (process.argv.includes('--graph')) console.log(JSON.stringify(graph, null, 2));
  if (violations.length) { console.error(violations.join('\n')); process.exitCode = 1; }
  else console.error(`Architecture guard passed: ${sources.length} sources scanned; protected viewer unchanged.`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
