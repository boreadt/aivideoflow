import { useEffect, useMemo, type ComponentType } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  useReactFlow,
  type NodeProps,
} from "@xyflow/react";
import NodePanel from "./components/NodePanel";
import Toolbar from "./components/Toolbar";
import WorkflowDialog from "./components/WorkflowDialog";
import RunHistoryDialog from "./components/RunHistoryDialog";
import ContextMenu from "./components/ContextMenu";
import * as api from "./api";
import SpecNode from "./nodes/SpecNode";
import { closeRunSocket, useWorkflowStore } from "./store";
import type { AppNode } from "./types";

export default function App() {
  const nodes = useWorkflowStore((s) => s.nodes);
  const edges = useWorkflowStore((s) => s.edges);
  const specs = useWorkflowStore((s) => s.specs);
  const running = useWorkflowStore((s) => s.running);
  const dryRun = useWorkflowStore((s) => s.dryRun);
  const useCache = useWorkflowStore((s) => s.useCache);
  const message = useWorkflowStore((s) => s.message);
  const dialog = useWorkflowStore((s) => s.dialog);
  const menu = useWorkflowStore((s) => s.menu);
  const zoom = useWorkflowStore((s) => s.zoom);
  const pastLen = useWorkflowStore((s) => s.past.length);
  const futureLen = useWorkflowStore((s) => s.future.length);

  const { fitView, screenToFlowPosition, setViewport } = useReactFlow();

  // 首次挂载：拉取插件元数据；卸载时关闭 WebSocket
  useEffect(() => {
    void useWorkflowStore.getState().fetchSpecs();
    return () => closeRunSocket();
  }, []);

  // 每个插件 id → 注入对应 spec 的通用渲染组件
  const nodeTypes = useMemo(() => {
    const map: Record<string, ComponentType<NodeProps<AppNode>>> = {};
    for (const s of specs) {
      map[s.id] = (props: NodeProps<AppNode>) => <SpecNode {...props} spec={s} />;
    }
    return map;
  }, [specs]);

  const colorById = useMemo(() => {
    const m: Record<string, string> = {};
    for (const s of specs) m[s.id] = s.color;
    return m;
  }, [specs]);

  // 节点右上角 ▶ 按钮 → 单节点运行
  useEffect(() => {
    const onRunNode = (e: Event) => {
      const detail = (e as CustomEvent<{ nodeId: string }>).detail;
      if (detail?.nodeId) void useWorkflowStore.getState().startSingleRun(detail.nodeId);
    };
    window.addEventListener("comfyflow:run-node", onRunNode);
    return () => window.removeEventListener("comfyflow:run-node", onRunNode);
  }, []);

  // 键盘：Ctrl+C/V 复制粘贴；Ctrl+Z 撤销；Ctrl+Y / Ctrl+Shift+Z 重做
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable)
      ) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const st = useWorkflowStore.getState();
      if (e.key === "c" || e.key === "C") {
        st.copySelection();
      } else if (e.key === "v" || e.key === "V") {
        st.paste();
      } else if (e.key === "z" || e.key === "Z") {
        e.preventDefault();
        if (e.shiftKey) st.redo();
        else st.undo();
      } else if (e.key === "y" || e.key === "Y") {
        e.preventDefault();
        st.redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---------- 保存 / 加载 ----------
  const handleSave = async (name: string) => {
    await api.saveWorkflow(name, { nodes, edges });
    useWorkflowStore.setState({ dialog: null, message: `已保存工作流「${name}」` });
  };

  const handleLoad = async (name: string) => {
    const graph = await api.loadWorkflow(name);
    useWorkflowStore.getState().loadWorkflowGraph(
      graph.nodes.map((n) => ({
        ...n,
        type: ((n.type as string) === "output" ? "save" : n.type) as string,
        dragHandle: ".node-shell",
        selected: false,
        data: {
          ...n.data,
          status: "idle",
          progress: undefined,
          output: undefined,
          error: undefined,
          raw: undefined,
          saved: [],
        } as AppNode["data"],
      })),
      graph.edges.map((e) => ({ ...e, selected: false })),
    );
    useWorkflowStore.setState({ dialog: null, message: `已加载工作流「${name}」` });
    requestAnimationFrame(() => fitView({ padding: 0.2 }));
  };

  const addNodeAt = (type: string, x: number, y: number) => {
    useWorkflowStore.getState().addNodeAt(type, screenToFlowPosition({ x, y }));
  };

  return (
    <div className="app">
      <Toolbar
        running={running}
        nodeCount={nodes.length}
        edgeCount={edges.length}
        message={message}
        dryRun={dryRun}
        useCache={useCache}
        onRun={() => void useWorkflowStore.getState().startRun()}
        onResume={() => void useWorkflowStore.getState().startResumeRun()}
        onSave={() => useWorkflowStore.setState({ dialog: "save" })}
        onLoad={() => useWorkflowStore.setState({ dialog: "load" })}
        onDemo={() => useWorkflowStore.getState().loadDemo()}
        onClear={() => useWorkflowStore.getState().clearAll()}
        onHistory={() => useWorkflowStore.setState({ dialog: "history" })}
        onToggleDryRun={() => useWorkflowStore.setState((s) => ({ dryRun: !s.dryRun }))}
        onToggleCache={() => useWorkflowStore.setState((s) => ({ useCache: !s.useCache }))}
      />
      <div className="app-main">
        <NodePanel specs={specs} />
        <div className="canvas-wrap">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={useWorkflowStore.getState().onNodesChange}
            onEdgesChange={useWorkflowStore.getState().onEdgesChange}
            onConnect={(conn) => useWorkflowStore.getState().connectEdges(conn)}
            nodeTypes={nodeTypes}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            minZoom={0.15}
            maxZoom={2.5}
            deleteKeyCode={["Delete", "Backspace"]}
            noWheelClassName="nowheel"
            onlyRenderVisibleElements
            onMove={(_, vp) => useWorkflowStore.setState({ zoom: vp.zoom })}
            onMoveEnd={(_, vp) => {
              // 亚像素修正：吸附到设备像素网格（考虑 Windows 显示缩放 dpr），
              // 缩放≈1 时吸附为 1 —— 文字落在整物理像素上才能启用清晰渲染，
              // 否则退化为发灰的灰度抗锯齿
              const dpr = window.devicePixelRatio || 1;
              const snap = (v: number) => Math.round(v * dpr) / dpr;
              const x = snap(vp.x);
              const y = snap(vp.y);
              const z = Math.abs(vp.zoom - 1) < 0.02 ? 1 : vp.zoom;
              if (x !== vp.x || y !== vp.y || z !== vp.zoom) {
                setViewport({ x, y, zoom: z }, { duration: 0 });
              }
            }}
            onNodeDragStop={(_, node) => {
              // 节点落点吸附设备像素网格：zoom=1 时保证文字清晰渲染
              const dpr = window.devicePixelRatio || 1;
              const snap = (v: number) => Math.round(v * dpr) / dpr;
              useWorkflowStore.setState((s) => ({
                nodes: s.nodes.map((n) =>
                  n.id === node.id
                    ? {
                        ...n,
                        position: {
                          x: snap(n.position.x),
                          y: snap(n.position.y),
                        },
                      }
                    : n,
                ),
              }));
            }}
            onNodeContextMenu={(e, node) => {
              const t = e.target as HTMLElement | null;
              if (t?.closest("input, textarea, select")) return;
              e.preventDefault();
              useWorkflowStore.setState({
                menu: { kind: "node", id: node.id, x: e.clientX, y: e.clientY },
              });
            }}
            onEdgeContextMenu={(e, edge) => {
              e.preventDefault();
              useWorkflowStore.setState({
                menu: { kind: "edge", id: edge.id, x: e.clientX, y: e.clientY },
              });
            }}
            onPaneContextMenu={(e) => {
              e.preventDefault();
              useWorkflowStore.setState({ menu: { kind: "pane", x: e.clientX, y: e.clientY } });
            }}
            defaultEdgeOptions={{ style: { stroke: "#55585f", strokeWidth: 1.6 } }}
            connectionLineStyle={{ stroke: "#60a5fa", strokeWidth: 2 }}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="#26262b" />
            <Controls showInteractive={false} />
            <MiniMap
              pannable
              zoomable
              maskColor="rgba(10,10,14,0.75)"
              nodeColor={(n) => colorById[(n.type as string) ?? ""] ?? "#52525b"}
            />
          </ReactFlow>
          {nodes.length === 0 && (
            <div className="canvas-empty">
              从左侧节点库点击添加节点，拖拽端口圆点连线构建流水线
            </div>
          )}
        </div>
      </div>
      <div className="app-footer">
        <span>
          拖拽画布平移 · 滚轮缩放 · Shift+框选多选 · Ctrl+C / Ctrl+V 复制粘贴 · Del
          删除 · 右键节点/连线/空白处打开菜单 · 拖动节点右下角调整大小 · Ctrl+Z 撤销
        </span>
        <span>
          撤销 {pastLen}/30{futureLen > 0 ? ` · 重做 ${futureLen}` : ""}
        </span>
        <span>{Math.round(zoom * 100)}%</span>
        <span className="footer-right">后端 127.0.0.1:8000</span>
      </div>
      {dialog === "history" ? (
        <RunHistoryDialog
          onClose={() => useWorkflowStore.setState({ dialog: null })}
          onApply={(events) => useWorkflowStore.getState().applyRunEvents(events)}
        />
      ) : (
        dialog && (
          <WorkflowDialog
            mode={dialog}
            onClose={() => useWorkflowStore.setState({ dialog: null })}
            onConfirm={dialog === "save" ? handleSave : handleLoad}
          />
        )
      )}
      {menu && (
        <ContextMenu
          menu={menu}
          specs={specs}
          onClose={() => useWorkflowStore.setState({ menu: null })}
          onDeleteNode={(id) => useWorkflowStore.getState().deleteNode(id)}
          onDuplicateNode={(id) => useWorkflowStore.getState().duplicateNode(id)}
          onDeleteEdge={(id) => useWorkflowStore.getState().deleteEdge(id)}
          onAddNode={(type) => addNodeAt(type, menu.x, menu.y)}
        />
      )}
    </div>
  );
}
