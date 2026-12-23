import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const markerOwners = new Map([
  ['data-count-badge', 'system/components/StableValue/index.tsx'],
  ['data-stable-value', 'system/components/StableValue/index.tsx'],
  ['data-single', 'system/components/PanelTabs/index.tsx'],
]);
const classOwners = new Map([
  ['count', 'system/components/StableValue/index.tsx'],
  ['panel-tab-count', 'system/components/PanelTabs/index.tsx'],
]);
const stableValue = 'system/components/StableValue/index.tsx';
const spelling = 'system/components/StableValue/spelling.ts';
const formatOwners = new Set([stableValue, ...['PanelTabs', 'NavItem', 'FilterMenu', 'ThreadItem', 'ThreadGroup', 'WorkGroupHeading', 'ChildrenChip'].map(name => `system/components/${name}/index.tsx`)]);

export function countSlotProblems(program, file, path, host = ts.sys) {
  const checker = program.getTypeChecker();
  const issues = [];
  const reject = node => issues.push(`${path}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}: render counts through a shared component slot`);
  if (!formatOwners.has(path)) for (const imported of ts.preProcessFile(file.text, true, true).importedFiles) {
    const target = ts.resolveModuleName(imported.fileName, file.fileName, program.getCompilerOptions(), host).resolvedModule;
    if (target?.resolvedFileName.replaceAll('\\', '/').endsWith(`/${spelling}`))
      issues.push(`${path}:${file.getLineAndCharacterOfPosition(imported.pos).line + 1}: count spelling is private to shared presentation owners`);
  }
  function isOpaqueFact(type) {
    if (type.isUnionOrIntersection()) return type.types.some(isOpaqueFact);
    return type.getProperties().some(property => property.declarations?.some(declaration => {
      if (!declaration.name || !ts.isComputedPropertyName(declaration.name)) return false;
      const key = checker.getSymbolAtLocation(declaration.name.expression);
      return key?.name === 'countPayload' && key.declarations?.some(origin =>
        origin.getSourceFile().fileName.replaceAll('\\', '/').endsWith(`/${spelling}`));
    }));
  }
  function visit(node) {
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(file);
      if (markerOwners.has(name) && markerOwners.get(name) !== path) reject(node);
      if ((name === 'class' || name === 'className') && node.initializer && ts.isStringLiteral(node.initializer)) {
        if (node.initializer.text.split(/\s+/).some(token => classOwners.has(token) && classOwners.get(token) !== path)) reject(node);
      }
    }
    if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)
      && isOpaqueFact(checker.getTypeAtLocation(node.expression))) reject(node);
    ts.forEachChild(node, visit);
  }
  visit(file);
  return issues;
}

// Owner facts screens must take from a ui-core projection (Studio issue 558, design §4). Today's sites are listed in
// count-slots-allowlist.txt; each Studio issue 558 step removes its own lines, and the list ends empty.
const threadFields = new Map([
  ['ThreadSummary', new Set(['awaiting_named_count', 'awaiting_named_count_exact', 'has_children', 'activity'])],
  ['ThreadDetails', new Set(['run_id', 'turn_id', 'recovering'])],
  ['ThreadExecution', new Set(['run_id', 'turn_id', 'recovering'])],
]);
const pageFields = new Set(['complete', 'emptyAllowed', 'coverage']);
// Page-state owners: the data layer's readers, the Work and Apps page projections and the count cut.
const pageOwners = ['/data/src/', '/ui-core/src/work.ts', '/ui-core/src/apps.ts', '/ui-core/src/accepted-page.ts'];
// Connectedness (Studio issue 558 #13) has one source. Screens take model.connection or the named facts in
// ui-core/src/owner-connection.ts; reading the owner view signal, the link state signal or an owner view's fields is
// refused as a property access, whatever is done with the value, so an alias, a destructuring or a switch has nothing
// to start from. These sites have no allowlist.
const rawConnection = [
  ['/data/src/store.ts', 'ShellboyData', new Set(['owner', 'connection'])],
  ['/data/src/protocol.ts', 'OwnerState', new Set(['state', 'info'])],
  ['/data/src/store-session.ts', 'OwnerView', new Set(['state', 'info'])],
];
const equality = [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken];
const normalized = name => name.replaceAll('\\', '/');
const isConsumer = path => path.startsWith('screens/') || path.startsWith('system/components/');
const isProduction = path => path !== spelling && !path.startsWith('../') && !path.startsWith('test/') && !/\.(test|typecheck|stories)\.tsx?$/.test(path);

function ownerName(declaration) {
  for (let node = declaration.parent; node; node = node.parent)
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isClassDeclaration(node)) return node.name?.text;
}

/** Returns `<rule> <path> <name>` for each owner-fact site in a consumer file. */
export function ownerSites(program, file, path) {
  const checker = program.getTypeChecker();
  const sites = [];
  const site = (rule, name) => sites.push(`${rule} ${path} ${name}`);
  const subject = program.getSourceFiles().find(source => normalized(source.fileName).endsWith('/ui-core/src/accepted-page.ts'));
  const alias = subject?.statements.find(statement => ts.isTypeAliasDeclaration(statement) && statement.name.text === 'SubjectState');
  const subjectType = alias && checker.getDeclaredTypeOfSymbol(checker.getSymbolAtLocation(alias.name));
  function ownerField(symbol, name) {
    for (const declaration of symbol?.declarations ?? []) {
      const source = normalized(declaration.getSourceFile().fileName);
      if (source.endsWith('/data/src/protocol.ts') && threadFields.get(ownerName(declaration))?.has(name)) return true;
      if (pageFields.has(name) && pageOwners.some(owner => source.includes(owner))) return true;
    }
    return false;
  }
  function connectionSource(symbol, name) {
    return (symbol?.declarations ?? []).some(declaration => {
      const source = normalized(declaration.getSourceFile().fileName);
      return rawConnection.some(([file, holder, names]) => source.endsWith(file) && ownerName(declaration) === holder && names.has(name));
    });
  }
  function visit(node) {
    if (isConsumer(path)) {
      if (ts.isPropertyAccessExpression(node)) {
        const symbol = checker.getSymbolAtLocation(node.name);
        if (ownerField(symbol, node.name.text)) site('owner-field', node.name.text);
        if (connectionSource(symbol, node.name.text)) site('connection', node.name.text);
      }
      if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
        const key = node.propertyName ?? node.name;
        const name = ts.isIdentifier(key) || ts.isStringLiteral(key) ? key.text : undefined;
        const symbol = name && checker.getTypeAtLocation(node.parent).getProperty(name);
        if (name && ownerField(symbol, name)) site('owner-field', name);
        if (name && connectionSource(symbol, name)) site('connection', name);
      }
    }
    if (isProduction(path) && !path.startsWith('system/section/')) {
      // A comparison reads a state; only a produced state is a site.
      if (subjectType && ts.isStringLiteral(node) && !ts.isCaseClause(node.parent)
        && !(ts.isBinaryExpression(node.parent) && equality.includes(node.parent.operatorToken.kind))) {
        const contextual = checker.getContextualType(node);
        if (contextual && checker.getNonNullableType(contextual) === subjectType) site('section-state', node.text);
      }
      if (ts.isCallExpression(node)) {
        const declaration = checker.getResolvedSignature(node)?.declaration;
        if (declaration && ts.isFunctionDeclaration(declaration) && declaration.name?.text === 'countFact'
          && normalized(declaration.getSourceFile().fileName).endsWith(`/${spelling}`) && declaration.parameters[0]?.name.getText() === 'count')
          site('raw-count', 'countFact');
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return sites;
}

/** Listed sites that are gone fail too, so the list only shrinks. */
export function compareSites(found, listed) {
  const remaining = [...listed], unlisted = [];
  for (const entry of found) {
    const at = remaining.indexOf(entry);
    if (at < 0) unlisted.push(entry); else remaining.splice(at, 1);
  }
  return { unlisted, gone: remaining };
}

export function readSiteAllowlist(path) {
  return readFileSync(path, 'utf8').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = resolve(root, '../../tsconfig.ui.json');
  const parsed = ts.getParsedCommandLineOfConfigFile(config, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: diagnostic => { throw Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')); } });
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const issues = program.getSourceFiles().flatMap(file => {
    const path = relative(root, file.fileName).split('\\').join('/');
    return !file.isDeclarationFile && !program.isSourceFileFromExternalLibrary(file) ? countSlotProblems(program, file, path) : [];
  });
  if (issues.length) { console.error(issues.join('\n')); process.exitCode = 1; }
  const found = program.getSourceFiles().flatMap(file => {
    const path = relative(root, file.fileName).split('\\').join('/');
    return !file.isDeclarationFile && !program.isSourceFileFromExternalLibrary(file) ? ownerSites(program, file, path) : [];
  });
  if (process.argv.includes('--list')) { console.log(found.sort().join('\n')); process.exit(); }
  const { unlisted, gone } = compareSites(found, readSiteAllowlist(join(root, 'system/count-slots-allowlist.txt')));
  if (unlisted.length) console.error(`Take these owner facts from a ui-core projection (Studio issue 558), not in the screen:\n  ${unlisted.join('\n  ')}`);
  if (gone.length) console.error(`Moved sites still listed. Remove them from count-slots-allowlist.txt:\n  ${gone.join('\n  ')}`);
  if (unlisted.length || gone.length) process.exitCode = 1;
}
