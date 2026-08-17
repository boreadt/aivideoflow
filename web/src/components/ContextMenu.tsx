import { useEffect, useRef } from "react";
import type { NodeSpec } from "../spec";

export interface CtxMenuState {
  kind: "node" | "edge" | "pane";
  id?: string;
  x: number;
  y: number;
}

interface Props {
  menu: CtxMenuState;
  specs: NodeSpec[];
  onClose: () => void;
  onDeleteNode: (id: string) => void;
  onDuplicateNode: (id: string) => void;
  onDeleteEdge: (id: string) => void;
  onAddNode: (type: string) => void;
}

/** 画布右键菜单：节点（复制/删除）、连线（删除）、空白处（按插件列表快速添加节点） */
export default function ContextMenu({
  menu,
  specs,
  onClose,
  onDeleteNode,
  onDuplicateNode,
  onDeleteEdge,
  onAddNode,
}: Props) {
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onWinPointerDown = (e: PointerEvent) => {
      if (
        boxRef.current &&
        e.target instanceof Node &&
        boxRef.current.contains(e.target)
      ) {
        return;
      }
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("pointerdown", onWinPointerDown, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", onWinPointerDown, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  // 防止菜单溢出视口
  const x = Math.min(menu.x, window.innerWidth - 200);
  const y = Math.min(menu.y, window.innerHeight - 200);
  const nodeId = menu.kind === "node" ? (menu.id ?? "") : "";
  const edgeId = menu.kind === "edge" ? (menu.id ?? "") : "";

  const run = (fn: () => void) => {
    fn();
    onClose();
  };

  return (
    <div className="ctx-menu" ref={boxRef} style={{ left: x, top: y }}>
      {menu.kind === "node" && (
        <>
          <div className="ctx-item" onClick={() => run(() => onDuplicateNode(nodeId))}>
            复制节点
          </div>
          <div className="ctx-item danger" onClick={() => run(() => onDeleteNode(nodeId))}>
            删除节点
          </div>
        </>
      )}
      {menu.kind === "edge" && (
        <div className="ctx-item danger" onClick={() => run(() => onDeleteEdge(edgeId))}>
          删除连线
        </div>
      )}
      {menu.kind === "pane" && (
        <>
          <div className="ctx-group">添加节点</div>
          {specs.map((s) => (
            <div key={s.id} className="ctx-item" onClick={() => run(() => onAddNode(s.id))}>
              <span className="ctx-dot" style={{ background: s.color }} />
              {s.name}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
