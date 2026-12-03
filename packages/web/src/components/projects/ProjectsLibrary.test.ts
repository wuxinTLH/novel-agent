import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('./ProjectsLibrary.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('ProjectsLibrary.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function nodesMatching(predicate: (node: ts.Node) => boolean): ts.Node[] {
  const matches: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (predicate(node)) matches.push(node);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return matches;
}

test('filter reset clears query and genre then focuses search without resetting sort or selection', () => {
  const declarations = nodesMatching((node) => ts.isVariableDeclaration(node) && node.name.getText(tree) === 'resetFilters');
  assert.equal(declarations.length, 1);
  const declaration = declarations[0] as ts.VariableDeclaration;
  assert.ok(declaration.initializer && ts.isArrowFunction(declaration.initializer));
  const calls: unknown[][] = [];
  const run = new Function('setQuery', 'setGenre', 'searchRef', 'return (' + declaration.initializer.getText(tree) + ')');
  const reset = run(
    (value: string) => calls.push(['query', value]),
    (value: string) => calls.push(['genre', value]),
    { current: { focus: () => calls.push(['focus']) } },
  );
  reset();
  assert.deepEqual(calls, [['query', ''], ['genre', 'all'], ['focus']]);
  assert.doesNotThrow(() => run(() => {}, () => {}, { current: null })());
});

test('focus target is the existing labelled search input, never a newly mounted action', () => {
  const inputs = nodesMatching((node) => ts.isJsxSelfClosingElement(node) && node.tagName.getText(tree) === 'input') as ts.JsxSelfClosingElement[];
  assert.equal(inputs.length, 1);
  const attributes = inputs[0].attributes.properties.map((attribute) => attribute.getText(tree));
  assert.ok(attributes.includes('type="search"'));
  assert.ok(attributes.includes('ref={searchRef}'));
  assert.ok(attributes.includes('value={query}'));
  assert.ok(source.includes('const searchRef = useRef<HTMLInputElement>(null)'));
});

test('toolbar and no-matches buttons share the focus-restoring reset handler', () => {
  const buttons = nodesMatching((node) => ts.isJsxOpeningElement(node) && node.tagName.getText(tree) === 'button') as ts.JsxOpeningElement[];
  const handlers = buttons.flatMap((button) => button.attributes.properties.filter((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(tree) === 'onClick'));
  assert.equal(handlers.filter((handler) => handler.getText(tree) === 'onClick={resetFilters}').length, 1);
  assert.equal(handlers.filter((handler) => handler.getText(tree).includes('if (projects.length) resetFilters();')).length, 1);
});
