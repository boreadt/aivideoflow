interface ToolbarProps {
  running: boolean;
  nodeCount: number;
  edgeCount: number;
  message: string;
  dryRun: boolean;
  useCache: boolean;
  onRun: () => void;
  onResume: () => void;
  onSave: () => void;
  onLoad: () => void;
  onDemo: () => void;
  onClear: () => void;
  onHistory: () => void;
  onToggleDryRun: () => void;
  onToggleCache: () => void;
}

export default function Toolbar({
  running,
  nodeCount,
  edgeCount,
  message,
  dryRun,
  useCache,
  onRun,
  onResume,
  onSave,
  onLoad,
  onDemo,
  onClear,
  onHistory,
  onToggleDryRun,
  onToggleCache,
}: ToolbarProps) {
  return (
    <div className="app-toolbar">
      <span className="brand">
        <span className="logo">◈</span>ComfyFlow
      </span>
      <span className="brand-sub">AI 视频生成工作流</span>
      <span className="tb-sep" />
      <button className="btn btn-primary" onClick={onRun} disabled={running}>
        {running ? "运行中…" : "▶ 运行"}
      </button>
      <button
        className="btn"
        onClick={onResume}
        disabled={running}
        title="续跑：从后向前找最近的有结果节点，冻结并只运行其下游（编辑过的优化结果也会被使用）"
      >
        ⏩ 续跑
      </button>
      <button className="btn" onClick={onSave} disabled={running}>
        保存
      </button>
      <button className="btn" onClick={onLoad} disabled={running}>
        加载
      </button>
      <button className="btn" onClick={onDemo} disabled={running}>
        示例
      </button>
      <button className="btn" onClick={onClear} disabled={running}>
        清空
      </button>
      <button className="btn" onClick={onHistory} disabled={running}>
        历史
      </button>
      <label className="tb-dry" title="不调用真实 API，快速体验流程">
        <input
          type="checkbox"
          checked={dryRun}
          onChange={onToggleDryRun}
          disabled={running}
        />
        演示模式
      </label>
      <label className="tb-dry" title="同参数重复运行直接复用上次结果，省 API 费用">
        <input
          type="checkbox"
          checked={useCache}
          onChange={onToggleCache}
          disabled={running}
        />
        使用缓存
      </label>
      <span className="tb-stats">
        {message && <span className="tb-msg">{message}</span>}
        <span>{nodeCount} 节点</span>
        <span>{edgeCount} 连线</span>
      </span>
    </div>
  );
}
