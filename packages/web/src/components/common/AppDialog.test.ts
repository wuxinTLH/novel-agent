import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('./AppDialog.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('AppDialog.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function callback(name: string) {
  let result: ts.Node | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === name && node.initializer && ts.isCallExpression(node.initializer)) result = node.initializer.arguments[0];
    ts.forEachChild(node, visit);
  };
  visit(tree); assert.ok(result);
  return ts.transpile('const run = ' + result.getText(tree), { target: ts.ScriptTarget.ES2022 });
}
function fixture() {
  const pending = { current: null as null | { resolve: (value: boolean) => void } };
  let rendered: unknown;
  class Element {}
  const opener = new Element();
  const confirm = new Function('pending', 'setRequest', 'document', 'HTMLElement', callback('confirm') + '; return run;')(
    pending, (value: unknown) => { rendered = value; }, { activeElement: opener }, Element,
  ) as (message: string) => Promise<boolean>;
  const close = new Function('pending', 'setRequest', callback('close') + '; return run;')(
    pending, (value: unknown) => { rendered = value; },
  ) as (value: boolean) => void;
  return { pending, confirm, close, get rendered() { return rendered; } };
}

test('concurrent request resolves false without replacing first resolver; cancel resolves once', async () => {
  const f = fixture(); const first = f.confirm('first'); const rendered = f.rendered;
  assert.equal(await f.confirm('second'), false); assert.equal(f.rendered, rendered);
  f.close(false); f.close(true); assert.equal(await first, false); assert.equal(f.pending.current, null);
  assert.equal(f.rendered, null);
});

test('confirmation resolves true and the next request gets an independent resolver', async () => {
  const f = fixture(); const first = f.confirm('first'); f.close(true); assert.equal(await first, true);
  const second = f.confirm('second'); f.close(false); assert.equal(await second, false);
});

test('provider unmount fails closed and clears the pending resolver', async () => {
  let cleanup: ts.Node | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(tree) === 'useEffect') cleanup = node.arguments[0];
    ts.forEachChild(node, visit);
  };
  visit(tree); assert.ok(cleanup);
  const code = ts.transpile('const effect = ' + cleanup.getText(tree), { target: ts.ScriptTarget.ES2022 });
  const f = fixture(); const first = f.confirm('pending at unmount');
  const effect = new Function('pending', code + '; return effect;')(f.pending) as () => () => void;
  effect()(); assert.equal(await first, false); assert.equal(f.pending.current, null);
  effect()(); // StrictMode cleanup replay cannot resolve an old request again.
});
