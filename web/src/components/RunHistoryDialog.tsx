import { useCallback, useEffect, useState } from "react";
import * as api from "../api";
import type { RunMeta } from "../api";
import type { RunEvent } from "../types";

const STATUS_META: Record<string, { label: string; color: string }> = {
  running: { label: "运行中", color: "#38bdf8" },
  success: { label: "成功", color: "#22c55e" },
  error: { label: "失败", color: "#ef4444" },
};

interface Props {
  onClose: () => void;
  /** 把该次运行的成功结果回填到画布同名节点 */
  onApply: (events: RunEvent[]) => void;
}

/** 运行历史面板：查看/删除历史运行，可把结果回填到画布 */
export default function RunHistoryDialog({ onClose, onApply }: Props) {
  const [list, setList] = useState<RunMeta[] | null>(null);
  const [detail, setDetail] = useState<RunMeta | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setList((await api.listRuns()).runs);
      setError("");
    } catch (e) {
      setError(`加载失败：${(e as Error).message}`);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openDetail = async (r: RunMeta) => {
    setBusy(true);
    setError("");
    try {
      const data = await api.getRun(r.run_id);
      setDetail(data.run);
      setEvents(data.events);
    } catch (e) {
      setError(`加载详情失败：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (runId: string) => {
    try {
      await api.deleteRun(runId);
      await refresh();
      if (detail?.run_id === runId) {
        setDetail(null);
        setEvents([]);
      }
    } catch (e) {
      setError(`删除失败：${(e as Error).message}`);
    }
  };

  const apply = () => {
    onApply(events);
    onClose();
  };

  const meta = (s: string) => STATUS_META[s] ?? { label: s, color: "#71717a" };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <h3>
          运行历史
          {detail && (
            <button className="btn btn-sm" style={{ marginLeft: 10 }} onClick={() => setDetail(null)}>
              ← 返回列表
            </button>
          )}
        </h3>

        {detail ? (
          <>
            <div className="hist-meta">
              <span style={{ color: meta(detail.status).color }}>{meta(detail.status).label}</span>
              <span>{detail.run_id}</span>
              <span>{detail.node_count} 节点</span>
              <span>{detail.dry_run ? "演示模式" : "真实运行"}</span>
              <span>{detail.created}</span>
              {detail.error && <span className="hist-err">{detail.error}</span>}
            </div>
            <div className="hist-events">
              {events.map((evt, i) => (
                <div key={i} className={`hist-line hist-${evt.status ?? evt.type}`}>
                  {evt.type === "run_end"
                    ? `[结束] ${evt.status}${evt.error ? "：" + evt.error : ""}`
                    : evt.type === "run_start"
                      ? "[开始]"
                      : `[节点 ${evt.node_id}] ${evt.status}${
                          evt.error ? "：" + evt.error : evt.output ? " → " + evt.output.kind : ""
                        }`}
                </div>
              ))}
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={onClose}>关闭</button>
              <button className="btn btn-primary" onClick={apply} disabled={events.length === 0}>
                把结果回填到画布
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="wf-list">
              {list === null && <div className="wf-empty">加载中…</div>}
              {list !== null && list.length === 0 && <div className="wf-empty">暂无运行历史</div>}
              {list?.map((r) => {
                const m = meta(r.status);
                return (
                  <div key={r.run_id} className="wf-row">
                    <div className="wf-row-info">
                      <div className="wf-row-name">
                        <span className="hist-dot" style={{ background: m.color }} />
                        {m.label} · {r.created}
                      </div>
                      <div className="wf-row-meta">
                        {r.run_id} · {r.node_count} 节点 · {r.dry_run ? "演示模式" : "真实运行"}
                      </div>
                    </div>
                    <button className="btn" disabled={busy} onClick={() => void openDetail(r)}>
                      详情
                    </button>
                    <button className="btn btn-danger" disabled={busy} onClick={() => void remove(r.run_id)}>
                      删除
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={() => void refresh()}>刷新</button>
              <button className="btn" onClick={onClose}>关闭</button>
            </div>
          </>
        )}
        {error && <div className="modal-error">{error}</div>}
      </div>
    </div>
  );
}
