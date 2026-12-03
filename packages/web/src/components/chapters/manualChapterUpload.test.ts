import assert from 'node:assert/strict';
import test from 'node:test';
import { runManualChapterUpload } from './manualChapterUpload.js';
import { translate } from '../../locals/core.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

test('synchronous gate spans confirmation and upload and ignores overlapping selections', async () => {
  const gate = { current: false };
  const approval = deferred<boolean>();
  const response = deferred<string>();
  const states: boolean[] = [];
  let uploads = 0;
  let applied = '';
  const upload = () => { uploads++; return response.promise; };
  const apply = (text: string) => { applied = text; };
  const pending = runManualChapterUpload(gate, 'unsaved', () => approval.promise, upload, apply, (state) => states.push(state));
  assert.equal(gate.current, true);
  assert.equal(uploads, 0, 'no side-effect before approval');
  const duplicate = () => runManualChapterUpload(gate, 'unsaved', async () => { throw new Error('duplicate confirm'); }, upload, apply, () => { throw new Error('duplicate pending'); });
  await duplicate();
  approval.resolve(true);
  await Promise.resolve();
  assert.equal(uploads, 1);
  await duplicate();
  assert.equal(applied, '');
  response.resolve('replacement');
  await pending;
  assert.equal(applied, 'replacement');
  assert.equal(uploads, 1);
  assert.equal(gate.current, false);
  assert.deepEqual(states, [true, false]);
});

test('cancel preserves all draft fields and filename, sends no upload, and allows retry', async () => {
  const gate = { current: false };
  const original = { title: 'my title', content: 'my draft', fileName: 'first.txt' };
  let draft = { ...original };
  let uploads = 0;
  const upload = async () => { uploads++; return { title: 'new', content: 'new', fileName: 'new.txt' }; };
  await runManualChapterUpload(gate, draft.content, async () => false, upload, (result) => { draft = result; }, () => {});
  assert.deepEqual(draft, original);
  assert.equal(uploads, 0);
  assert.equal(gate.current, false);
  await runManualChapterUpload(gate, draft.content, async () => true, upload, (result) => { draft = result; }, () => {});
  assert.equal(uploads, 1);
  assert.equal(draft.content, 'new');
});

test('empty editor uploads without confirmation, while whitespace is still an unsaved draft', async () => {
  const gate = { current: false };
  let confirms = 0;
  let applied = '';
  const confirm = async () => { confirms++; return false; };
  await runManualChapterUpload(gate, '', confirm, async () => 'text', (text) => { applied = text; }, () => {});
  assert.equal(confirms, 0);
  assert.equal(applied, 'text');
  await runManualChapterUpload(gate, '  \n', confirm, async () => 'lost whitespace', (text) => { applied = text; }, () => {});
  assert.equal(confirms, 1);
  assert.equal(applied, 'text');
});

test('failed upload preserves draft, propagates the normal error and releases pending state', async () => {
  const gate = { current: false };
  const states: boolean[] = [];
  const original = { content: 'draft', title: 'title', fileName: 'old.txt' };
  let draft = { ...original };
  const failure = new Error('sandbox rejected file');
  await assert.rejects(runManualChapterUpload(gate, draft.content, async () => true, async () => { throw failure; }, (result) => { draft = result; }, (state) => states.push(state)), (error) => error === failure);
  assert.deepEqual(draft, original);
  assert.deepEqual(states, [true, false]);
  assert.equal(gate.current, false);
});

test('failed confirmation also releases pending without uploading', async () => {
  const gate = { current: false };
  await assert.rejects(runManualChapterUpload(gate, 'draft', async () => { throw new Error('dialog failed'); }, async () => { throw new Error('must not upload'); }, () => {}, () => {}), /dialog failed/);
  assert.equal(gate.current, false);
});

test('replacement warning and actions have English translations', () => {
  for (const text of ['上传文件将替换当前尚未保存的正文，是否继续？取消将保留当前输入。', '替换当前正文？', '上传并替换']) {
    assert.notEqual(translate('en', text), text);
  }
});
