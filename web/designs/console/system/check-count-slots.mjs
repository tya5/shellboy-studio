import { dirname, relative, resolve } from 'node:path';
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = resolve(root, '../../tsconfig.ui.json');
  const parsed = ts.getParsedCommandLineOfConfigFile(config, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: diagnostic => { throw Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')); } });
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const issues = program.getSourceFiles().flatMap(file => {
    const path = relative(root, file.fileName).split('\\').join('/');
    return !file.isDeclarationFile && !program.isSourceFileFromExternalLibrary(file) ? countSlotProblems(program, file, path) : [];
  });
  if (issues.length) { console.error(issues.join('\n')); process.exitCode = 1; }
}
