import { useLocale } from '../../locals/useLocale';
import { useRef, useState } from 'react';
import type { Project } from '../../../../../shared/types';
import { manualChapterRequestSchema } from '../../../../../shared/manual-chapters';
import { nextChapterNumber } from '../../hooks/generation/generationState';
import { MAX_TEXT_FILE_BYTES } from '../../hooks/chapters/manualChapter';
import { api } from '../../services/api';
import Modal from '../common/Modal';
import { useConfirm } from '../common/AppDialog';
import { runManualChapterUpload } from './manualChapterUpload';

export default function ManualChapterModal({ project, busy, onClose, onSave }: {
  project: Project; busy: boolean; onClose: () => void;
  onSave: (input: {number:number;title:string;content:string;requestId:string;workflowId?:string}) => Promise<void>;
}) {
  const { t } = useLocale();
  const confirm = useConfirm();
  const [number, setNumber] = useState(String(nextChapterNumber(project)));
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [encoding, setEncoding] = useState<'utf-8'|'gb18030'>('utf-8');
  const [fileName, setFileName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<{payload:string;id:string} | undefined>(undefined);
  const uploading = useRef(false);
  const saving = useRef(false);
  const locked = busy || loading;
  return <Modal wide title={t("手动添加正文")} close={onClose} busy={locked} dirty={!!title || !!content} error={error}>
    <form onSubmit={async event => {
      event.preventDefault();
      if (locked || uploading.current || saving.current) return;
      saving.current = true;
      setError('');
      try {
        const input = {number:Number(number),title:title.trim(),content,workflowId:project.workflow?.id};
        const payload = JSON.stringify(input);
        if (request.current?.payload !== payload) request.current = {payload,id:crypto.randomUUID()};
        const parsed = manualChapterRequestSchema.parse({...input,requestId:request.current!.id});
        await onSave(parsed);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : t("保存失败，输入已保留。"));
      } finally { saving.current = false; }
    }}>
      <p className="info-note">{t("直接编辑或上传一份 TXT 正文，每次添加一章。保存为本地正式章节后可继续编辑，并在平台页上传 / 送审；此处不会触发远端发布。")}</p>
      <label>{t("文本文件编码")}<select value={encoding} disabled={locked} onChange={e => setEncoding(e.target.value as typeof encoding)}><option value="utf-8">{t("UTF-8（默认）")}</option><option value="gb18030">GB18030 / GBK</option></select></label>
      <label>{t("上传 TXT 正文（可选，最多 2 MB）")}<input type="file" accept=".txt,text/plain" disabled={locked} onChange={async event => {
        const file = event.target.files?.[0]; event.target.value='';
        if (!file || locked || uploading.current || saving.current) return;
        try {
          await runManualChapterUpload(uploading, content,
            () => confirm(t("上传文件将替换当前尚未保存的正文，是否继续？取消将保留当前输入。"), {
              title: t("替换当前正文？"), confirmText: t("上传并替换"), danger: true,
            }),
            async () => {
              setError('');
              if (!/\.txt$/i.test(file.name)) throw new Error(t("目前支持 TXT 纯文本正文，请先将文档另存为 TXT。"));
              if(file.size > MAX_TEXT_FILE_BYTES) throw new Error(t("文件不能超过 2 MB。"));
              const body = new FormData(); body.append('file', file); body.append('encoding', encoding);
              return api<{ text: string }>('/file-sandbox/chapter', { method: 'POST', body });
            },
            ({ text }) => {
              setContent(text); setFileName(file.name);
              if(!title.trim()) setTitle(file.name.replace(/\.txt$/i,'').slice(0,120));
            }, setLoading);
        } catch(failure) { setError(failure instanceof Error ? failure.message : t("读取失败，原输入未改变。")); }
      }}/></label>
      {fileName && <p className="info-note">{t("已载入：")}{fileName}{t("。可在下方修改，正文不会自动去除标题或拆分章节。")}</p>}
      <label>{t("章号")}<input required type="number" min={1} max={1000000} step={1} value={number} disabled={locked} onChange={e=>setNumber(e.target.value)}/></label>
      <label>{t("章节标题")}<input required maxLength={120} value={title} disabled={locked} placeholder={t("例如：第1章 故事开始")} onChange={e=>setTitle(e.target.value)}/></label>
      <label>{t("正文")}<textarea required rows={18} maxLength={200000} value={content} disabled={locked} placeholder={t("在这里粘贴或编写章节正文，也可从 TXT 文件载入")} onChange={e=>setContent(e.target.value)}/></label>
      <p className="info-note">{content.length.toLocaleString()} {t("/ 200000 字符 · 相同章号不会覆盖已有章节；请在书稿编辑器修改原章。")}</p>
      <button className="button primary full" disabled={locked || !title.trim() || !content.trim()}>{t("保存为正式章节")}</button>
    </form>
  </Modal>;
}
