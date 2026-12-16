import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { programFor, renderLifetimeProblems } from './check-render-lifetime.mjs';

function check(text) {
  const name = '/virtual/Fixture.tsx';
  const host = ts.createCompilerHost({ noLib: true });
  host.getSourceFile = (file, target) => file === name ? ts.createSourceFile(file, text, target, true, ts.ScriptKind.TSX) : undefined;
  host.fileExists = file => file === name;
  const program = programFor([name], host);
  return renderLifetimeProblems(program, program.getSourceFile(name), 'Fixture.tsx');
}

test('rejects element bindings captured by nested functions', () => {
  assert.match(check('function App() { const footer = <Footer />; const normal = () => <main>{footer}</main>; return normal; }')[0], /captures element binding `footer`/);
  assert.match(check('function App() { const footer = <Footer />; return <button onClick={() => show(footer)} />; }')[0], /`footer`/);
  assert.match(check('function Steps() { const detail = <p />; return <ol>{steps.map(step => <li>{detail}</li>)}</ol>; }')[0], /`detail`/);
  assert.match(check('function App() { const rows = items.map(item => <Row />); return <List onClick={() => rows} />; }')[0], /`rows`/);
  assert.match(check('function App() { let late; late = <p />; const read = () => late; return read; }')[0], /`late`/);
  assert.match(check('function App() { const slots = { a: <A /> }; return <Region render={() => slots.a} />; }')[0], /`slots`/);
});

test('rejects hook results that hold elements', () => {
  assert.match(check('function useMenu() { return { trigger: <button />, open: false }; }')[0], /hook `useMenu` returns elements/);
  assert.match(check('function useMenu() { const menu = <Menu />; return { menu }; }')[0], /hook `useMenu`/);
  assert.match(check('const useBody = () => ({ body: cond ? <p /> : null });')[0], /hook `useBody`/);
  assert.match(check('function useList() { return { rows: useMemo(() => <Rows />, []) }; }')[0], /hook `useList`/);
});

test('follows element values through bindings', () => {
  // Object and array literals.
  assert.match(check('function App() { const footer = <Footer />; const facts = { footer }; return <Region render={() => facts.footer} />; }').join('\n'), /captures element binding `facts`/);
  assert.match(check('function App() { const footer = <Footer />; const list = [footer]; return <Region render={() => list[0]} />; }').join('\n'), /`list`/);
  assert.match(check('function useOpener() { const control = <Toggle />; const opener = { slot, control }; return { opener }; }')[0], /hook `useOpener` returns elements/);
  assert.match(check('function useParts() { const parts = [<A />]; return { parts }; }')[0], /hook `useParts`/);
  // Destructuring.
  assert.match(check('function App() { const { a } = { a: <A /> }; return <Region render={() => a} />; }')[0], /`a`/);
  assert.match(check('function App() { const slots = { a: <A /> }; const { a: shown } = slots; return <Region render={() => shown} />; }').join('\n'), /`shown`/);
  assert.match(check('function App() { const [first] = [<A />]; return <Region render={() => first} />; }')[0], /`first`/);
  // Intermediate variables.
  assert.match(check('function App() { const footer = <Footer />; const shown = footer; const also = cond ? shown : null; return <Region render={() => also} />; }').join('\n'), /`also`/);
  assert.match(check('function useBody() { const body = <p />; const kept = body; return { kept }; }')[0], /hook `useBody`/);
  // Writes through a ref.
  assert.match(check('function App() { const ref = useRef(); ref.current = <A />; return <Region render={() => ref.current} />; }')[0], /`ref`/);
  assert.match(check('function useKeep() { const ref = useRef(); ref.current = <A />; return ref; }')[0], /hook `useKeep`/);
  // Hook results that hold elements.
  assert.match(check('function useMenu() { return { trigger: <button /> }; } function Row() { const menu = useMenu(); return <li onClick={() => show(menu)} />; }').join('\n'), /captures element binding `menu`/);
  assert.match(check('function useMenu() { return { trigger: <button /> }; } function useRow() { const menu = useMenu(); return { menu }; }').join('\n'), /hook `useRow`/);
});

test('permits elements rendered in place, render functions and data-only hooks', () => {
  assert.deepEqual(check('function App() { const footer = <Footer />; return <main onClick={() => go()}>{footer}</main>; }'), []);
  assert.deepEqual(check('function Menu() { return items.map(item => { const content = <span />; const close = () => done(); return <li onClick={close}>{content}</li>; }); }'), []);
  assert.deepEqual(check('function App() { const slots = { a: () => <A data={data} /> }; return <Region slots={slots} onClose={() => slots.a} />; }'), []);
  assert.deepEqual(check('function useRowMenu() { const [open, setOpen] = useState(false); return { open, close: () => setOpen(false) }; }'), []);
  assert.deepEqual(check('function useRows() { const render = (row) => <Row row={row} />; return { render }; }'), []);
  assert.deepEqual(check('function App() { const footer = <Footer />; const shown = !!footer; const same = footer === other; return <main onClick={() => go(shown, same)}>{footer}</main>; }'), []);
  assert.deepEqual(check('function usePanel() { const ref = useRef(); const opener = { expanded, ref, toggle: () => go() }; return { opener }; } function App() { const panel = usePanel(); return <B onClick={() => panel.opener.toggle()} />; }'), []);
  assert.deepEqual(check('function App() { const footer = <Footer />; function inner() { const footer = 1; return footer; } return <main>{footer}{inner()}</main>; }'), []);
});
