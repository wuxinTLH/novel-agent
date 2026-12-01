import { useEffect, useRef, useState, type FormEvent } from 'react';
import { modelProtocols, protocolLabels, type ModelProfile, type ModelProtocol } from '../../../../../shared/types';
import { useLocale } from '../../locals/useLocale';
import { api, ApiError } from '../../services/api';
import { useConfirm } from '../common/AppDialog';

const path = '/admin/global-models';
const modelPath = (id: string) => path + '/' + encodeURIComponent(id);
type Fields = Pick<ModelProfile, 'name' | 'baseUrl' | 'model' | 'protocol' | 'enabled'>;
const blank: Fields = { name: '', baseUrl: '', model: '', protocol: 'chat-completions', enabled: true };

// Explicitly project response metadata so no extra properties are retained in UI state.
function publicRow({ id, name, baseUrl, model, protocol, enabled, hasKey, createdAt }: ModelProfile): ModelProfile {
  return { id, name, baseUrl, model, protocol, enabled, hasKey, createdAt, scope: 'global' };
}

export default function GlobalModelsPanel({ onBusy, onDirty }: {
  onBusy: (busy: boolean) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const { t } = useLocale();
  const confirm = useConfirm();
  const [rows, setRows] = useState<ModelProfile[]>();
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [form, setForm] = useState<Fields>();
  const [editId, setEditId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<'saved' | 'deleted' | 'failed' | 'denied' | 'unknown'>();
  const keyInput = useRef<HTMLInputElement>(null);
  const operation = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadFailed(false);
    void api<ModelProfile[]>(path, { cache: 'no-store', signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setRows(data.map(publicRow));
    }).catch(() => {
      if (!controller.signal.aborted) setLoadFailed(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [revision]);

  useEffect(() => () => {
    if (operation.current) { operation.current.abort(); onBusy(false); }
    onDirty(false);
  }, [onBusy, onDirty]);

  const start = (row?: ModelProfile) => {
    setEditId(row?.id);
    setForm(row ? { name: row.name, baseUrl: row.baseUrl, model: row.model, protocol: row.protocol, enabled: row.enabled } : blank);
    setMessage(undefined);
  };
  const cancel = () => { setForm(undefined); setEditId(undefined); onDirty(false); };
  const update = <K extends keyof Fields>(key: K, value: Fields[K]) => {
    setForm((current) => current && { ...current, [key]: value });
    onDirty(true);
  };
  const run = async (action: (signal: AbortSignal) => Promise<void>, success: 'saved' | 'deleted') => {
    if (operation.current || loadFailed || loading) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    onBusy(true);
    setMessage(undefined);
    try {
      await action(controller.signal);
      if (!controller.signal.aborted) {
        setMessage(success);
        window.dispatchEvent(new Event('novel-global-models-changed'));
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        // Never render an untrusted response body from a request containing a credential.
        setMessage(error instanceof ApiError && (error.status === 401 || error.status === 403) ? 'denied' :
          error instanceof ApiError && error.status >= 400 && error.status < 500 ? 'failed' : 'unknown');
      }
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) { setBusy(false); onBusy(false); }
    }
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form || operation.current || loading || loadFailed) return;
    const apiKey = keyInput.current?.value.trim();
    const { name, baseUrl, model, protocol, enabled } = form;
    if (!name.trim() || !baseUrl.trim() || !model.trim() || (!editId && !apiKey)) { setMessage('failed'); return; }
    const body = JSON.stringify({ name: name.trim(), baseUrl: baseUrl.trim(), model: model.trim(), protocol, enabled, ...(apiKey ? { apiKey } : {}) });
    if (keyInput.current) keyInput.current.value = '';
    void run(async (signal) => {
      const saved = publicRow(await api<ModelProfile>(editId ? modelPath(editId) : path, { method: editId ? 'PUT' : 'POST', body, signal, cache: 'no-store' }));
      if (signal.aborted) return;
      setRows((current) => editId ? current?.map((row) => row.id === editId ? saved : row) : [...(current ?? []), saved]);
      cancel();
    }, 'saved');
  };
  const remove = async (row: ModelProfile) => {
    if (!(await confirm(t('删除全局模型「{name}」？使用它的工作流将需要重新选择模型。', { name: row.name }),
      { danger: true, confirmText: t('删除') }))) return;
    void run(async (signal) => {
      await api<void>(modelPath(row.id), { method: 'DELETE', signal, cache: 'no-store' });
      if (!signal.aborted) setRows((current) => current?.filter((item) => item.id !== row.id));
    }, 'deleted');
  };
  const locked = busy || loading || loadFailed || message === 'unknown' || message === 'denied';
  return <div className="administration-stack" aria-busy={busy || loading}>
    <header className="administration-section-heading">
      <div><h3>{t('全局 API 密钥')}</h3><p>{t('管理所有用户可选的共享模型。密钥不会返回浏览器。')}</p></div>
    </header>
    <div className="administration-actions">
      <button type="button" className="is-primary" disabled={locked || !!form} onClick={() => start()}>{t('新增模型')}</button>
      <button type="button" disabled={busy || loading} onClick={() => { setMessage(undefined); setRevision((value) => value + 1); }}>{t('重新加载')}</button>
    </div>
    {loading && <p role="status">{t('正在读取服务端状态…')}</p>}
    {loadFailed && <p className="administration-feedback is-error" role="alert">{t('无法读取全局模型，请重新加载。')}</p>}
    {message && <p className={message === 'saved' || message === 'deleted' ? 'administration-feedback' : 'administration-feedback is-error'} role={message === 'saved' || message === 'deleted' ? 'status' : 'alert'}>{
      message === 'saved' ? t('全局模型已保存。') : message === 'deleted' ? t('全局模型已删除。') :
      message === 'unknown' ? t('提交结果未知；请重新加载列表核对后再操作。') :
      message === 'denied' ? t('没有管理全局模型的权限。') : t('无法保存或删除全局模型，请检查配置。')
    }</p>}
    {form && <form className="administration-card" onSubmit={submit} autoComplete="off">
      <h4>{t(editId ? '修改模型' : '新增模型')}</h4>
      <fieldset className="administration-fields" disabled={locked}>
        <label>{t('显示名称')}<input required maxLength={100} value={form.name} onChange={(event) => update('name', event.target.value)} /></label>
        <label>{t('服务地址')} (Base URL)<input type="url" required value={form.baseUrl} onChange={(event) => update('baseUrl', event.target.value)} /></label>
        <label>{t('模型 ID')}<input required maxLength={100} value={form.model} onChange={(event) => update('model', event.target.value)} /></label>
        <label>{t('接口协议')}<select value={form.protocol} onChange={(event) => update('protocol', event.target.value as ModelProtocol)}>
          {modelProtocols.map((value) => <option value={value} key={value}>{protocolLabels[value]}</option>)}
        </select></label>
        <label>API Key<input ref={keyInput} type="password" autoComplete="new-password" maxLength={1000} required={!editId} onChange={() => onDirty(true)} />
          {editId && <small>{t('留空以保留原密钥')}</small>}
        </label>
        <label className="administration-checkbox"><input type="checkbox" checked={form.enabled} onChange={(event) => update('enabled', event.target.checked)} />{t('启用')}</label>
        <div className="administration-actions administration-full"><button type="submit" className="is-primary">{t('保存模型')}</button></div>
      </fieldset>
      <button type="button" disabled={busy} onClick={cancel}>{t('取消')}</button>
    </form>}
    {!loading && !loadFailed && !rows?.length && <p>{t('尚未配置全局模型。')}</p>}
    {!!rows?.length && <div className="administration-table-wrap"><table aria-label={t('全局 API 密钥')}>
      <thead><tr><th scope="col">{t('模型配置')}</th><th scope="col">{t('状态')}</th><th scope="col">{t('操作')}</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}>
        <th scope="row"><strong>{row.name}</strong><small>{row.model} · {protocolLabels[row.protocol]} · {row.baseUrl}</small></th>
        <td>{t(row.enabled ? '已启用全局模型' : '已停用全局模型')}</td>
        <td><div className="administration-actions">
          <button type="button" disabled={locked || !!form} onClick={() => start(row)} aria-label={t('修改模型 {value1}', { value1: row.name })}>{t('编辑')}</button>
          <button type="button" disabled={locked || !!form} onClick={() => void remove(row)} aria-label={t('删除模型 {value1}', { value1: row.name })}>{t('删除')}</button>
        </div></td>
      </tr>)}</tbody>
    </table></div>}
  </div>;
}
