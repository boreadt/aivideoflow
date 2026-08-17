 # -*- coding: utf-8 -*-
"""comfyflow 后端冒烟测试：health / 工作流 CRUD / dry-run 执行 + WebSocket 状态流 / 循环检测"""

import asyncio
import json
import os
import sys
import time

# 本机存在 http_proxy 环境变量（会劫持 localhost 请求返回 502），本地测试需直连
os.environ["NO_PROXY"] = "*"
os.environ["no_proxy"] = "*"

import requests
from websockets.asyncio.client import connect

BASE = "http://127.0.0.1:8000"
WS_BASE = "ws://127.0.0.1:8000"

PASS = []
FAIL = []


def check(name, ok, extra=""):
    if ok:
        PASS.append(name)
        print(f"  PASS  {name}")
    else:
        FAIL.append(name)
        print(f"  FAIL  {name}  {extra}")


def test_rest():
    r = requests.get(f"{BASE}/api/health", timeout=10)
    check("health", r.status_code == 200 and r.json().get("ok") is True)

    graph = {"nodes": [{"id": "x1", "type": "prompt", "data": {"prompt": "猫"}}], "edges": []}
    r = requests.post(f"{BASE}/api/workflow/save", json={"name": "冒烟测试", "graph": graph}, timeout=10)
    check("save", r.status_code == 200, r.text[:100])

    r = requests.post(f"{BASE}/api/workflow/save", json={"name": "冒烟测试", "graph": graph}, timeout=10)
    check("save conflict 409", r.status_code == 409)

    r = requests.get(f"{BASE}/api/workflow/list", timeout=10)
    names = [w["name"] for w in r.json().get("workflows", [])]
    check("list contains", "冒烟测试" in names)

    r = requests.get(f"{BASE}/api/workflow/冒烟测试", timeout=10)
    check("load graph", r.status_code == 200 and r.json()["graph"]["nodes"][0]["id"] == "x1")

    r = requests.delete(f"{BASE}/api/workflow/冒烟测试", timeout=10)
    check("delete", r.status_code == 200)
    r = requests.get(f"{BASE}/api/workflow/冒烟测试", timeout=10)
    check("deleted 404", r.status_code == 404)


async def run_ws(payload):
    r = requests.post(f"{BASE}/api/run", json=payload, timeout=10)
    run_id = r.json()["run_id"]
    events = []
    async with connect(f"{WS_BASE}/ws/run/{run_id}") as ws:
        async for msg in ws:
            events.append(json.loads(msg))
            if events[-1]["type"] == "run_end":
                break
    return run_id, events


async def test_run():
    nodes = [
        {"id": "p1", "type": "prompt", "position": {"x": 0, "y": 0},
         "data": {"prompt": "一只猫在草地上奔跑", "hint": "更电影感", "result": ""}},
        {"id": "s1", "type": "sora2", "position": {"x": 300, "y": 0},
         "data": {"prompt": "", "aspectRatio": "9:16", "duration": "12", "size": "large"}},
        {"id": "g1", "type": "gptimage", "position": {"x": 300, "y": 200},
         "data": {"prompt": "", "size": "auto"}},
    ]
    edges = [
        {"id": "e1", "source": "p1", "target": "s1", "sourceHandle": "out_text", "targetHandle": "in_prompt"},
        {"id": "e2", "source": "p1", "target": "g1", "sourceHandle": "out_text", "targetHandle": "in_prompt"},
    ]
    run_id, events = await run_ws({"nodes": nodes, "edges": edges, "dry_run": True})
    check("run_id returned", bool(run_id))

    statuses = {}
    kinds = {}
    for ev in events:
        if ev.get("type") == "node_status":
            statuses[ev["node_id"]] = ev.get("status")
            if ev.get("output"):
                kinds[ev["node_id"]] = ev["output"]["kind"]
    check("all nodes success",
          statuses.get("p1") == "success" and statuses.get("s1") == "success" and statuses.get("g1") == "success",
          str(statuses))
    check("output kinds",
          kinds.get("p1") == "text" and kinds.get("s1") == "video" and kinds.get("g1") == "image",
          str(kinds))
    check("run_end success", events[-1].get("type") == "run_end" and events[-1].get("status") == "success")
    streams = [e for e in events if e.get("type") == "node_status" and e.get("node_id") == "p1"
               and e.get("progress", {}).get("phase") == "stream"]
    check("prompt stream progress", len(streams) >= 2, f"streams={len(streams)}")
    raws = {e["node_id"]: e.get("raw") for e in events
            if e.get("type") == "node_status" and e.get("raw")}
    check("sora2 raw json 回传", isinstance(raws.get("s1"), dict)
          and raws["s1"].get("dry_run") is True, str(raws))
    check("prompt raw json 回传", isinstance(raws.get("p1"), dict)
          and bool(raws["p1"].get("text")), str(raws.get("p1")))
    print(f"  run_id={run_id}, 事件数={len(events)}")


async def test_cycle():
    nodes = [
        {"id": "p2", "type": "prompt", "position": {"x": 0, "y": 0}, "data": {"prompt": "x", "hint": "", "result": ""}},
        {"id": "s2", "type": "sora2", "position": {"x": 300, "y": 0},
         "data": {"prompt": "", "aspectRatio": "9:16", "duration": "12", "size": "large"}},
    ]
    edges = [
        {"id": "e1", "source": "p2", "target": "s2", "sourceHandle": "out_text", "targetHandle": "in_prompt"},
        {"id": "e2", "source": "s2", "target": "p2", "sourceHandle": "out_video", "targetHandle": "in_prompt"},
    ]
    _, events = await run_ws({"nodes": nodes, "edges": edges, "dry_run": True})
    end = events[-1]
    check("cycle detected",
          end.get("type") == "run_end" and end.get("status") == "error" and "循环" in str(end.get("error", "")),
          str(end))


async def test_single_node_seeds():
    """单节点运行：上游结果经 inputs 种子注入，上游节点不执行"""
    nodes = [{"id": "s3", "type": "sora2", "position": {"x": 0, "y": 0},
              "data": {"prompt": "", "aspectRatio": "16:9", "duration": "12", "size": "large"}}]
    _, events = await run_ws({"nodes": nodes, "edges": [], "dry_run": True,
                              "inputs": {"in_prompt": "来自上游的提示词"}})
    check("seeds 注入运行成功",
          any(e.get("node_id") == "s3" and e.get("status") == "success" for e in events)
          and events[-1].get("status") == "success",
          str([e for e in events if e.get("node_id") == "s3"]))

    _, events2 = await run_ws({"nodes": nodes, "edges": [], "dry_run": True})
    err_evts = [e for e in events2 if e.get("node_id") == "s3" and e.get("status") == "error"]
    check("无提示词且无上游输入 → 节点报错",
          len(err_evts) == 1 and "提示词为空" in str(err_evts[0].get("error", "")),
          str(err_evts))


async def test_run_history():
    """运行历史：落盘、索引、WS 重放、删除"""
    import time as _t
    nodes = [{"id": "h1", "type": "prompt", "position": {"x": 0, "y": 0},
              "data": {"prompt": "历史测试", "hint": "", "result": ""}}]
    r = requests.post(f"{BASE}/api/run",
                      json={"nodes": nodes, "edges": [], "dry_run": True}, timeout=10)
    run_id = r.json()["run_id"]

    meta = {}
    for _ in range(40):
        meta = requests.get(f"{BASE}/api/runs/{run_id}", timeout=10).json()["run"]
        if meta["status"] != "running":
            break
        _t.sleep(0.25)
    check("历史索引记录终态", meta.get("status") == "success" and meta.get("dry_run") is True,
          str(meta))

    events = requests.get(f"{BASE}/api/runs/{run_id}", timeout=10).json()["events"]
    check("历史事件落盘", any(e.get("type") == "run_end" for e in events),
          f"events={len(events)}")

    replayed = []
    async with connect(f"{WS_BASE}/ws/run/{run_id}") as ws:
        async for msg in ws:
            replayed.append(json.loads(msg))
            if replayed[-1].get("type") == "run_end":
                break
    check("WS 历史重放一致",
          [e.get("type") for e in replayed] == [e.get("type") for e in events],
          f"replayed={len(replayed)}")

    lst = requests.get(f"{BASE}/api/runs", timeout=10).json()["runs"]
    check("历史列表可见", any(x["run_id"] == run_id for x in lst))

    d = requests.delete(f"{BASE}/api/runs/{run_id}", timeout=10)
    check("历史删除", d.status_code == 200)
    check("删除后 404", requests.get(f"{BASE}/api/runs/{run_id}", timeout=10).status_code == 404)


def test_result_cache():
    """结果缓存：同参数命中不重复执行、参数变化不命中、可关闭"""
    import os
    import sys
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
    from executor import WorkflowRunner
    from nodes.base import NodePlugin, Param, Port, register as _register

    # 清理上次运行留下的 faketest 缓存，保证测试可重复
    cache_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "runs", "cache")
    if os.path.isdir(cache_dir):
        for f in os.listdir(cache_dir):
            if f.startswith("faketest_"):
                os.remove(os.path.join(cache_dir, f))

    calls = {"n": 0}

    @_register
    class FakeNode(NodePlugin):
        id = "faketest"
        name = "缓存测试节点"
        color = "#999999"
        group = "其他"
        desc = "test"
        params = [Param("in_p", "p", "P", "input")]
        outputs = [Port("out_text", "text", "T")]
        output_kind = "text"

        def run(self, ctx):
            calls["n"] += 1
            return {"out_text": "缓存结果"}, {"fake": True}

    def run_once(p: str, use_cache: bool) -> list:
        evts = []
        WorkflowRunner(lambda e: evts.append(e)).run(
            [{"id": "c1", "type": "faketest", "data": {"p": p}}], [],
            dry_run=False, use_cache=use_cache)
        return evts

    run_once("相同", True)
    evts2 = run_once("相同", True)
    check("缓存命中不重复执行", calls["n"] == 1, f"calls={calls['n']}")
    cached_evt = next(e for e in evts2 if e.get("node_id") == "c1" and e.get("output"))
    check("缓存事件标记 cached", cached_evt.get("raw", {}).get("cached") is True, str(cached_evt))
    check("缓存结果一致", cached_evt["output"]["value"] == "缓存结果")

    run_once("不同", True)
    check("参数变化不命中缓存", calls["n"] == 2, f"calls={calls['n']}")
    run_once("不同", False)
    check("use_cache=False 跳过缓存", calls["n"] == 3, f"calls={calls['n']}")


def test_plugin_registry():
    """插件注册表自动加载 + /api/nodes 元数据"""
    import os
    import sys
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
    from nodes import get_all_plugins
    ids = {p.id for p in get_all_plugins()}
    check("插件注册表自动加载",
          {"prompt", "sora2", "gptimage", "minimax", "save", "firstframe"} <= ids, str(ids))

    r = requests.get(f"{BASE}/api/nodes", timeout=10)
    check("specs 200", r.status_code == 200)
    nodes = r.json().get("nodes", [])
    check("specs 插件齐全",
          {"prompt", "sora2", "gptimage", "minimax", "save", "firstframe"} <= {n["id"] for n in nodes})
    check("specs 结构合法",
          all(n.get("name") and n.get("color") and isinstance(n.get("params"), list)
              and isinstance(n.get("outputs"), list) for n in nodes))
    sora = next((n for n in nodes if n["id"] == "sora2"), {})
    check("sora2 参数含默认值与选项",
          any(p.get("handle") == "in_aspect" and p.get("default") == "9:16"
              and p.get("options") for p in sora.get("params", [])),
          str(sora.get("params")))
    check("sora2 含 URL 输出端口",
          any(o.get("handle") == "out_url" and o.get("kind") == "text"
              for o in sora.get("outputs", [])), str(sora.get("outputs")))
    save = next((n for n in nodes if n["id"] == "save"), {})
    check("save 节点 widget=none 端口",
          any(p.get("handle") == "in_video" and p.get("widget") == "none" and p.get("kind") == "video"
              for p in save.get("params", [])),
          str(save.get("params")))
    ff = next((n for n in nodes if n["id"] == "firstframe"), {})
    check("firstframe 为对话历史节点",
          ff.get("features", {}).get("chat_history") is True
          and ff.get("output_kind") == "text", str(ff.get("features")))
    pr = next((n for n in nodes if n["id"] == "prompt"), {})
    scene = next((p for p in pr.get("params", []) if p.get("handle") == "in_scene"), {})
    check("prompt 镜头参数含选项说明与分组",
          scene.get("group") == "镜头参数"
          and "极远景" in (scene.get("option_hints") or {})
          and "特写" in (scene.get("options") or []),
          str(scene))


def test_param_resolution():
    """参数端口取值优先级：上游连线 > 人工填写 > API 默认值"""
    import os
    import sys
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
    import threading
    from executor import WorkflowRunner
    runner = WorkflowRunner(lambda evt: None)
    outputs = {"src": {"out_text": "上游值"}}
    lock = threading.Lock()
    incoming = [("src", "out_text", "in_aspect")]
    v1 = runner._param("n1", "in_aspect", "aspectRatio", {"aspectRatio": "人工值"},
                       incoming, outputs, lock, "9:16")
    check("param: 上游优先", v1 == "上游值", str(v1))
    v2 = runner._param("n2", "in_aspect", "aspectRatio", {"aspectRatio": "人工值"},
                       [], outputs, lock, "9:16")
    check("param: 人工填写", v2 == "人工值", str(v2))
    v3 = runner._param("n3", "in_aspect", "aspectRatio", {"aspectRatio": ""},
                       [], outputs, lock, "9:16")
    check("param: 默认值兜底", v3 == "9:16", str(v3))


async def test_minimax_and_output():
    nodes = [
        {"id": "m1", "type": "minimax", "position": {"x": 0, "y": 0},
         "data": {"prompt": "海边日落", "ratio": "16:9", "duration": "5", "resolution": "2K"}},
        {"id": "g1", "type": "gptimage", "position": {"x": 0, "y": 300},
         "data": {"prompt": "一只猫", "size": "auto"}},
        {"id": "o1", "type": "save", "position": {"x": 420, "y": 0}, "data": {"saved": []}},
    ]
    edges = [
        {"id": "e1", "source": "m1", "target": "o1", "sourceHandle": "out_video", "targetHandle": "in_video"},
        {"id": "e2", "source": "g1", "target": "o1", "sourceHandle": "out_image", "targetHandle": "in_image"},
    ]
    _, events = await run_ws({"nodes": nodes, "edges": edges, "dry_run": True})

    kinds = {}
    for ev in events:
        if ev.get("type") == "node_status" and ev.get("output"):
            kinds[ev["node_id"]] = ev["output"].get("kind")
    check("minimax video output", kinds.get("m1") == "video", str(kinds))

    out_events = [e for e in events if e.get("node_id") == "o1" and e.get("output")]
    check("output node success",
          len(out_events) == 1 and out_events[0].get("status") == "success",
          str(out_events))
    files = (out_events[0].get("output") or {}).get("files", []) if out_events else []
    check("output node saved 2 files",
          len(files) == 2 and {f["kind"] for f in files} == {"video", "image"},
          str(files))
    check("minimax raw json 回传",
          any(e.get("node_id") == "m1" and isinstance(e.get("raw"), dict) for e in events))
    check("run_end success",
          events[-1].get("type") == "run_end" and events[-1].get("status") == "success")
    print(f"  输出文件: {files}")


async def main():
    # 等待服务就绪
    for _ in range(20):
        try:
            requests.get(f"{BASE}/api/health", timeout=3)
            break
        except Exception:
            time.sleep(0.5)
    print("== REST ==")
    test_rest()
    print("== dry-run 执行（prompt → sora2 + gptimage 并行）==")
    await test_run()
    print("== 循环依赖检测 ==")
    await test_cycle()
    print("== minimax + 输出保存节点 ==")
    await test_minimax_and_output()
    print("== 参数端口取值优先级 ==")
    test_param_resolution()
    print("== 插件注册表 / 节点元数据 ==")
    test_plugin_registry()
    print("== 运行历史持久化 ==")
    await test_run_history()
    print("== 结果缓存 ==")
    test_result_cache()
    print("== 单节点运行（种子输入） ==")
    await test_single_node_seeds()
    print(f"\n结果: {len(PASS)} PASS, {len(FAIL)} FAIL")
    if FAIL:
        sys.exit(1)


if __name__ == "__main__":
    asyncio.run(main())
