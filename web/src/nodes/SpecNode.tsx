import { memo, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useReactFlow, type NodeProps } from "@xyflow/react";
import {
  Field,
  Lightbox,
  NodeShell,
  OutputPreview,
  PORT_COLORS,
  ProgressLine,
  Row,
  type ZoomItem,
} from "./common";
import type { AppNode, AppNodeData, ImportedItem, SavedFile } from "../types";
import type { NodeSpec, ParamSpec } from "../spec";

function formatSize(n: number): string {
  if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
  if (n >= 1024) return (n / 1024).toFixed(1) + " KB";
  return n + " B";
}

/** 带悬停提示的自定义下拉框（原生 select 无法对选项悬停显示说明） */
function SelectWidget({
  id,
  p,
  value,
  updateNodeData,
}: {
  id: string;
  p: ParamSpec;
  value: string;
  updateNodeData: (id: string, patch: Record<string, unknown>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const ddRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (btnRef.current?.contains(t) || ddRef.current?.contains(t)) return;
      setOpen(false);
      setHovered(null);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [open]);

  const toggle = () => {
    if (!open) {
      const r = btnRef.current?.getBoundingClientRect();
      if (r) {
        setPos({
          x: Math.min(r.left, window.innerWidth - 260),
          y: Math.min(r.bottom + 4, window.innerHeight - 320),
        });
      }
      setOpen(true);
    } else {
      setOpen(false);
      setHovered(null);
    }
  };

  const current = value || p.default;

  return (
    <>
      <button
        type="button"
        ref={btnRef}
        className="cf-input cf-select-btn nowheel nodrag"
        onClick={toggle}
      >
        <span className="cf-select-val">{current}</span>
        <span className="cf-select-arrow">{open ? "▴" : "▾"}</span>
      </button>
      {open && pos &&
        createPortal(
          <div ref={ddRef} className="cf-dropdown" style={{ left: pos.x, top: pos.y }}>
            {/* 提示栏恒定渲染（固定高度占位），避免插入提示改变下拉高度、
               使选项列表位移而反复触发 mouseenter/leave 造成闪烁 */}
            <div className="cf-dropdown-hint">
              {hovered && p.option_hints?.[hovered] ? (
                <>
                  <b>{hovered}</b>：{p.option_hints[hovered]}
                </>
              ) : (
                <span className="cf-hint-empty">&nbsp;</span>
              )}
            </div>
            <div className="cf-dropdown-list">
              <div
                className={`cf-option cf-option-empty${!current ? " selected" : ""}`}
                title="清除选择"
                onMouseEnter={() => setHovered("")}
                onMouseLeave={() => setHovered((h) => (h === "" ? null : h))}
                onClick={() => {
                  updateNodeData(id, { [p.field]: "" });
                  setOpen(false);
                  setHovered(null);
                }}
              >
                &nbsp;
              </div>
              {(p.options ?? []).map((o) => (
                <div
                  key={o}
                  className={`cf-option${o === current ? " selected" : ""}`}
                  onMouseEnter={() => setHovered(o)}
                  onMouseLeave={() => setHovered((h) => (h === o ? null : h))}
                  onClick={() => {
                    updateNodeData(id, { [p.field]: o });
                    setOpen(false);
                    setHovered(null);
                  }}
                >
                  {o}
                </div>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}


/** 选项块：把 options 平铺成可直接点选的网格（无二级下拉），悬停显示说明 */
function ChipWidget({
  id,
  p,
  value,
  updateNodeData,
}: {
  id: string;
  p: ParamSpec;
  value: string;
  updateNodeData: (id: string, patch: Record<string, unknown>) => void;
}) {
  const current = value || p.default;
  return (
    <div className="cf-chip-grid nowheel">
      {(p.options ?? []).map((o) => {
        const sel = o === current;
        return (
          <button
            key={o}
            type="button"
            className={`cf-chip nodrag${sel ? " selected" : ""}`}
            title={p.option_hints?.[o] ? `${o}：${p.option_hints[o]}` : o}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => updateNodeData(id, { [p.field]: sel ? "" : o })}
          >
            {o}
          </button>
        );
      })}
    </div>
  );
}


function SavedItem({
  f,
  onZoom,
}: {
  f: SavedFile;
  onZoom: (item: ZoomItem) => void;
}) {
  const [failed, setFailed] = useState(false);

  return (
    <div className="out-item">
      <div className="out-item-head">
        <span className="out-kind">{f.kind === "video" ? "🎬" : "🖼️"}</span>
        <span className="out-name" title={f.path}>{f.name}</span>
        {f.size > 0 && (
          <a className="btn btn-sm" href={f.url} download={f.name}>
            下载
          </a>
        )}
      </div>
      {f.size > 0 && <div className="out-meta">{formatSize(f.size)}</div>}
      {failed ? (
        <div className="out-failed">
          <span>预览加载失败</span>
          <a className="btn btn-sm" href={f.url} target="_blank" rel="noreferrer">
            打开原始链接
          </a>
        </div>
      ) : f.kind === "video" ? (
        <div className="out-preview-wrap">
          <video
            className="out-preview"
            src={f.url}
            controls
            onError={() => setFailed(true)}
          />
          <button
            type="button"
            className="preview-zoom"
            onClick={() => onZoom({ kind: "video", src: f.url })}
          >
            ⛶ 全屏
          </button>
        </div>
      ) : (
        <img
          className="out-preview out-img"
          src={f.url}
          alt={f.name}
          onError={() => setFailed(true)}
          onClick={() => onZoom({ kind: "image", src: f.url })}
        />
      )}
    </div>
  );
}

/** 本地导入面板：选择本地图片/视频 → 上传 /api/upload → 写入节点 data.imported 作为输出 */
function ImportPanel({
  id,
  data,
  updateNodeData,
}: {
  id: string;
  data: AppNodeData;
  updateNodeData: (id: string, patch: Record<string, unknown>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const items: ImportedItem[] = Array.isArray(data.imported) ? (data.imported as ImportedItem[]) : [];

  const onPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (!files.length) return;
    setBusy(true);
    setErr(null);
    const added: ImportedItem[] = [];
    try {
      for (const f of files) {
        const fd = new FormData();
        fd.append("file", f);
        const res = await fetch("/api/upload", { method: "POST", body: fd });
        if (!res.ok) {
          const t = await res.text();
          throw new Error(t.slice(0, 140) || `HTTP ${res.status}`);
        }
        const j = await res.json();
        added.push({ url: j.url, kind: j.kind, name: j.name, size: j.size });
      }
      updateNodeData(id, { imported: [...items, ...added] });
    } catch (ex) {
      setErr(String(ex));
    } finally {
      setBusy(false);
    }
  };

  const remove = (i: number) => {
    updateNodeData(id, { imported: items.filter((_, idx) => idx !== i) });
  };

  return (
    <Field label="本地导入（所选文件作为节点输出）" className="field-grow">
      <div className="import-panel nodrag">
        <input
          ref={inputRef}
          type="file"
          accept="image/*,video/*"
          multiple
          hidden
          onChange={onPick}
        />
        <button
          type="button"
          className="btn btn-sm btn-import"
          disabled={busy}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => inputRef.current?.click()}
        >
          {busy ? "上传中…" : "选择图片/视频"}
        </button>
        {err && <div className="import-err">{err}</div>}
        {items.length > 0 && (
          <div className="import-list">
            {items.map((it, i) => (
              <div key={i} className="import-item">
                {it.kind === "image" ? (
                  <img className="import-thumb" src={it.url} alt={it.name} />
                ) : (
                  <span className="import-video-ic">🎬</span>
                )}
                <span className="import-name" title={it.url}>{it.name}</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  title="移除"
                  onClick={() => remove(i)}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Field>
  );
}

function Widget({
  id,
  p,
  value,
  updateNodeData,
}: {
  id: string;
  p: ParamSpec;
  value: string;
  updateNodeData: (id: string, patch: Record<string, unknown>) => void;
}) {
  if (p.widget === "textarea") {
    return (
      <textarea
        className="cf-input cf-textarea nowheel nodrag nopan"
        rows={p.rows ?? 3}
        placeholder={p.placeholder}
        value={value}
        onChange={(e) => updateNodeData(id, { [p.field]: e.target.value })}
      />
    );
  }
  if (p.widget === "chips") {
    return <ChipWidget id={id} p={p} value={value} updateNodeData={updateNodeData} />;
  }
  if (p.widget === "select") {
    if (p.option_hints && Object.keys(p.option_hints).length > 0) {
      return <SelectWidget id={id} p={p} value={value} updateNodeData={updateNodeData} />;
    }
    return (
      <select
        className="cf-input nowheel nodrag"
        value={value || p.default}
        onChange={(e) => updateNodeData(id, { [p.field]: e.target.value })}
      >
        <option value=""> </option>
        {(p.options ?? []).map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      className="cf-input nowheel nodrag"
      placeholder={p.placeholder}
      value={value}
      onChange={(e) => updateNodeData(id, { [p.field]: e.target.value })}
    />
  );
}

/** 通用节点：完全由插件 spec 驱动渲染（后端加插件，前端零改动） */
function SpecNodeComponent({ id, data, spec }: NodeProps<AppNode> & { spec: NodeSpec }) {
  const d = data as AppNodeData;
  const { updateNodeData } = useReactFlow();
  const [zoom, setZoom] = useState<ZoomItem | null>(null);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const boxRef = useRef<HTMLTextAreaElement | null>(null);

  const streaming = d.status === "running" && d.progress?.phase === "stream";
  const isStreamNode = !!spec.features.stream_text;

  // 流式输出期间自动滚动到底部（每帧节流，避免高频 scrollTop 导致文本栅格化模糊）
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const id = requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
    return () => cancelAnimationFrame(id);
  }, [d.result]);

  const requiredParams = spec.params.filter((p) => p.required);
  const requiredFilled =
    requiredParams.length === 0 ||
    requiredParams.every((p) => String(d[p.field] ?? "").trim() !== "");

  // 参数分组：无 group 的平铺；有 group 的折叠展示
  const plainParams: ParamSpec[] = [];
  const paramGroups: { name: string; items: ParamSpec[] }[] = [];
  for (const p of spec.params) {
    if (p.group) {
      let g = paramGroups.find((x) => x.name === p.group);
      if (!g) {
        g = { name: p.group, items: [] };
        paramGroups.push(g);
      }
      g.items.push(p);
    } else {
      plainParams.push(p);
    }
  }

  return (
    <NodeShell
      id={id}
      title={spec.name}
      color={spec.color}
      status={d.status}
      width={d.width}
      height={d.height}
      raw={d.raw}
      canRun={requiredFilled}
    >
      {plainParams.map((p) => (
        <Field key={p.handle} className={p.widget === "textarea" ? "field-grow" : undefined}>
          <Row
            side="in"
            label={p.label}
            handleId={p.handle}
            portType={p.kind}
            color={PORT_COLORS[p.kind] ?? "#7dd3fc"}
          />
          {p.widget !== "none" && (
            <div className="param-widget-row nodrag">
              <div className="param-widget-main">
                <Widget
                  id={id}
                  p={p}
                  value={String(d[p.field] ?? "")}
                  updateNodeData={updateNodeData}
                />
              </div>
              {spec.features.chat_history && p.handle === "in_hint" && (
                <button
                  type="button"
                  className="btn btn-sm btn-send"
                  title="发送建议，让 AI 基于当前结果继续迭代"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    window.dispatchEvent(
                      new CustomEvent("comfyflow:run-node", { detail: { nodeId: id } }),
                    );
                  }}
                >
                  发送
                </button>
              )}
            </div>
          )}
        </Field>
      ))}

      {paramGroups.map((g) => {
        const selectedCount = g.items.filter(
          (it) => String(d[it.field] ?? "").trim() !== "",
        ).length;
        const isGridGroup = g.name === "镜头参数";
        if (isGridGroup) {
          // 镜头参数组：常开标题 + 3 列矩形网格，每格一个独立下拉框（横向多列摆放）
          return (
            <div key={g.name} className="cf-param-group grid-open">
              <div className="cf-group-title">
                {g.name}（{selectedCount}/{g.items.length}）
              </div>
              <div className="cf-grid-3 nodrag">
                {g.items.map((p) => (
                  <div key={p.handle} className="cf-grid-cell">
                    <span className="cf-grid-label" title={p.label}>{p.label}</span>
                    <Widget
                      id={id}
                      p={p}
                      value={String(d[p.field] ?? "")}
                      updateNodeData={updateNodeData}
                    />
                  </div>
                ))}
              </div>
            </div>
          );
        }
        const isOpen = !!openGroups[g.name];
        return (
          <div key={g.name} className="cf-param-group">
            <button
              type="button"
              className="cf-group-toggle nodrag"
              title="展开/收起该组参数"
              onClick={() => setOpenGroups((o) => ({ ...o, [g.name]: !o[g.name] }))}
            >
              <span className={`result-arrow${isOpen ? " open" : ""}`}>▸</span>
              {g.name}（{selectedCount}/{g.items.length}）
            </button>
            {isOpen &&
              g.items.map((p) => (
                <Field key={p.handle}>
                  <Row
                    side="in"
                    label={p.label}
                    handleId={p.handle}
                    portType={p.kind}
                    color={PORT_COLORS[p.kind] ?? "#7dd3fc"}
                  />
                  <div className="param-widget-row nodrag">
                    <div className="param-widget-main">
                      <Widget
                        id={id}
                        p={p}
                        value={String(d[p.field] ?? "")}
                        updateNodeData={updateNodeData}
                      />
                    </div>
                  </div>
                </Field>
              ))}
          </div>
        );
      })}

      {spec.features.result_box && (
        <Field label="优化结果" className="field-grow">
          <textarea
            ref={boxRef}
            className={`cf-result nowheel nodrag nopan${streaming && isStreamNode ? " streaming" : ""}`}
            rows={6}
            placeholder="运行后显示优化结果，可直接编辑删改"
            value={(d.result as string) ?? ""}
            readOnly={streaming && isStreamNode}
            onChange={(e) => updateNodeData(id, { result: e.target.value })}
          />
        </Field>
      )}

      {spec.features.chat_history && (
        <div className="chat-row nodrag">
          <span className="chat-info">对话 {(d.history?.length ?? 0) / 2} 轮</span>
          <button
            type="button"
            className="btn btn-sm"
            title="清除对话历史，开始全新优化"
            onClick={() => updateNodeData(id, { history: [] })}
          >
            清除对话
          </button>
        </div>
      )}

      {spec.features.local_import && (
        <ImportPanel id={id} data={d} updateNodeData={updateNodeData} />
      )}

      {spec.features.save_list && (
        <Field label="预览 / 已保存文件（本地 downloads/ 目录）" className="field-grow">
          {d.saved && d.saved.length > 0 ? (
            <div className="out-list nodrag">
              {d.saved.map((f, i) => (
                <SavedItem key={i} f={f} onZoom={setZoom} />
              ))}
            </div>
          ) : (
            <div className="out-empty nodrag">
              把上方视频/图片端口连接到生成节点，运行后自动下载保存；点击预览可全屏放大
            </div>
          )}
        </Field>
      )}

      {spec.outputs.map((o) => (
        <Row
          key={o.handle}
          side="out"
          label={o.label}
          handleId={o.handle}
          portType={o.kind}
          color={PORT_COLORS[o.kind] ?? "#7dd3fc"}
        />
      ))}

      {(spec.output_kind === "video" || spec.output_kind === "image") && (
        <OutputPreview output={d.output} />
      )}

      <ProgressLine status={d.status} progress={d.progress} error={d.error} />
      <Lightbox item={zoom} onClose={() => setZoom(null)} />
    </NodeShell>
  );
}

export default memo(SpecNodeComponent);
