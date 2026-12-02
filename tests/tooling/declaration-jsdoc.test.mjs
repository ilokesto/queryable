import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';

const repository = path.resolve(import.meta.dirname, '../..');

test('declaration build: exported runtime callables and public Symbol signatures -> retain semantic JSDoc tags', async () => {
  const configPath = path.join(repository, 'tsconfig.json');
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, repository);
  assert.equal(config.error, undefined);
  assert.deepEqual(parsed.errors, []);
  const program = ts.createProgram(parsed.fileNames, { ...parsed.options, noEmit: true });

  const sourceChecker = program.getTypeChecker();
  const resolve = symbol => symbol?.flags & ts.SymbolFlags.Alias ? sourceChecker.getAliasedSymbol(symbol) : symbol;
  const exportedSymbols = new Set(program.getSourceFiles()
    .filter(file => !file.isDeclarationFile)
    .flatMap(file => {
      const module = sourceChecker.getSymbolAtLocation(file);
      return module ? sourceChecker.getExportsOfModule(module).map(resolve) : [];
    }));
  let callableCount = 0;
  let operatorCount = 0;
  for (const file of program.getSourceFiles().filter(file => !file.isDeclarationFile)) {
    const declarationPath = path.join(repository, 'dist', path.relative(path.join(repository, 'src'), file.fileName))
      .replace(/\.ts$/, '.d.ts');
    const text = await readFile(declarationPath, 'utf8');
    assert.ok(text, declarationPath);
    const declaration = ts.createSourceFile(declarationPath, text, ts.ScriptTarget.Latest, true);
    assert.deepEqual(declaration.parseDiagnostics, [], declarationPath);
    const functions = new Map();
    const operators = new Map();
    function collect(node) {
      if (ts.isFunctionDeclaration(node) && node.name) {
        functions.set(node.name.text, [...functions.get(node.name.text) ?? [], node]);
      }
      if (ts.isVariableStatement(node)) {
        for (const variable of node.declarationList.declarations) {
          if (ts.isIdentifier(variable.name)) {
            functions.set(variable.name.text, [node]);
          }
        }
      }
      if (node.name && ts.isComputedPropertyName(node.name)
        && (ts.isMethodSignature(node) || ts.isMethodDeclaration(node))) {
        const name = node.name.expression.getText();
        operators.set(name, [...operators.get(name) ?? [], node]);
      }
      ts.forEachChild(node, collect);
    }
    collect(declaration);
    function requireTags(nodes, name) {
      const tags = nodes.flatMap(node => [...node.jsDoc ?? []].flatMap(doc => [...doc.tags ?? []]))
        .map(tag => tag.tagName.text);
      assert.ok(tags.includes('description'), `${declarationPath}: ${name} lost @description`);
      assert.ok(tags.includes('example'), `${declarationPath}: ${name} lost @example`);
    }
    const module = sourceChecker.getSymbolAtLocation(file);
    for (const exported of module ? sourceChecker.getExportsOfModule(module) : []) {
      const symbol = resolve(exported);
      const node = symbol?.valueDeclaration;
      if (node && node.getSourceFile() === file
        && (ts.isFunctionDeclaration(node) || (ts.isVariableDeclaration(node)
          && sourceChecker.getTypeOfSymbolAtLocation(symbol, node).getCallSignatures().length))) {
        requireTags(functions.get(symbol.name) ?? [], symbol.name);
        callableCount++;
      }
    }
    function inspectOperators(node) {
      if (node.name && ts.isComputedPropertyName(node.name) && ts.isMethodSignature(node)) {
        const key = resolve(sourceChecker.getSymbolAtLocation(node.name.expression));
        if (exportedSymbols.has(key)) {
          requireTags(operators.get(node.name.expression.getText()) ?? [], node.name.getText());
          operatorCount++;
        }
      }
      ts.forEachChild(node, inspectOperators);
    }
    inspectOperators(file);
  }
  assert.ok(callableCount > 0);
  assert.ok(operatorCount > 0);
});
