import type { RunEvent } from "./types";

/**
 * 订阅一次运行的状态事件流。
 * 返回一个关闭函数（组件卸载/重新运行时调用）。
 */
export function openRunSocket(
  runId: string,
  onEvent: (evt: RunEvent) => void,
  onClose?: () => void,
): () => void {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const url = `${proto}://${location.host}/ws/run/${runId}`;
  const ws = new WebSocket(url);
  ws.onmessage = (msg) => {
    try {
      onEvent(JSON.parse(msg.data) as RunEvent);
    } catch {
      /* ignore */
    }
  };
  ws.onclose = () => onClose?.();
  ws.onerror = () => {
    /* onclose 随后触发 */
  };
  return () => {
    try {
      ws.close();
    } catch {
      /* ignore */
    }
  };
}
