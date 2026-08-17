import { useReactFlow } from "@xyflow/react";
import { createNode } from "../nodes/nodeTypes";
import type { NodeSpec } from "../spec";

/** 节点库：由插件 spec 驱动（后端加插件自动出现，前端零改动） */
export default function NodePanel({ specs }: { specs: NodeSpec[] }) {
  const { addNodes, screenToFlowPosition } = useReactFlow();

  const add = (type: string) => {
    const pos = screenToFlowPosition({
      x: window.innerWidth / 2 + (Math.random() - 0.5) * 160,
      y: window.innerHeight / 2 + (Math.random() - 0.5) * 120,
    });
    addNodes(createNode(type, pos, specs));
  };

  // 按 group 分组（保持 spec 顺序）
  const groups: { title: string; items: NodeSpec[] }[] = [];
  for (const s of specs) {
    const g = groups.find((x) => x.title === s.group);
    if (g) g.items.push(s);
    else groups.push({ title: s.group || "其他", items: [s] });
  }

  return (
    <div className="node-panel">
      <div className="panel-title">节点库</div>
      <div className="panel-hint">点击添加节点，拖拽端口圆点连线</div>
      {groups.map((g) => (
        <div key={g.title}>
          <div className="panel-group-title">{g.title}</div>
          {g.items.map((it) => (
            <div key={it.id} className="panel-item" onClick={() => add(it.id)}>
              <span className="panel-dot" style={{ background: it.color }} />
              <span>
                <div className="panel-item-name">{it.name}</div>
                <div className="panel-item-desc">{it.desc}</div>
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
