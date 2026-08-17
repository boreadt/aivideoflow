import { useEffect, useState } from "react";
import * as api from "../api";
import type { WorkflowMeta } from "../api";

interface Props {
  mode: "save" | "load";
  onClose: () => void;
  /** 保存：name → 保存并关闭；加载：name → 载入并关闭。抛错时对话框内展示 */
  onConfirm: (name: string) => Promise<void>;
}

export default function WorkflowDialog({ mode, onClose, onConfirm }: Props) {
  const [name, setName] = useState("");
  const [list, setList] = useState<WorkflowMeta[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (mode === "load") {
      void refreshList();
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const refreshList = async () => {
    try {
      const data = await api.listWorkflows();
      setList(data.workflows);
      setError("");
    } catch (e) {
      setError(`加载列表失败：${(e as Error).message}`);
    }
  };

  const doSave = async () => {
    if (!name.trim()) {
      setError("请输入工作流名称");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onConfirm(name.trim());
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const doPick = async (n: string) => {
    setBusy(true);
    setError("");
    try {
      await onConfirm(n);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const doDelete = async (n: string) => {
    try {
      await api.deleteWorkflow(n);
      await refreshList();
    } catch (e) {
      setError(`删除失败：${(e as Error).message}`);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{mode === "save" ? "保存工作流" : "加载工作流"}</h3>
        {mode === "save" ? (
          <>
            <input
              className="cf-input"
              autoFocus
              placeholder="工作流名称，例如：海边日落视频"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void doSave();
              }}
            />
            <div className="modal-actions">
              <button className="btn" onClick={onClose}>
                取消
              </button>
              <button className="btn btn-primary" onClick={() => void doSave()} disabled={busy}>
                {busy ? "保存中…" : "保存"}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="wf-list">
              {list === null && <div className="wf-empty">加载中…</div>}
              {list !== null && list.length === 0 && (
                <div className="wf-empty">暂无已保存的工作流</div>
              )}
              {list?.map((wf) => (
                <div key={wf.name} className="wf-row">
                  <div className="wf-row-info">
                    <div className="wf-row-name">{wf.name}</div>
                    <div className="wf-row-meta">
                      {wf.saved_at} · {wf.nodes} 节点 / {wf.edges} 连线
                    </div>
                  </div>
                  <button className="btn" disabled={busy} onClick={() => void doPick(wf.name)}>
                    载入
                  </button>
                  <button
                    className="btn btn-danger"
                    disabled={busy}
                    onClick={() => void doDelete(wf.name)}
                  >
                    删除
                  </button>
                </div>
              ))}
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={onClose}>
                关闭
              </button>
            </div>
          </>
        )}
        {error && <div className="modal-error">{error}</div>}
      </div>
    </div>
  );
}
