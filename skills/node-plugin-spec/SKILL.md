---
name: comfyflow-node-plugin
description: ComfyFlow（comfyflow/ 目录）新增/修改后端节点插件时的编写规范（黑盒自包含方案）。当需要添加新的 AI 生成节点（如可灵、即梦、Runway 等视频/图片接口）、修改现有节点参数或调试插件注册时使用。规范保证：每个节点文件完全自包含（请求/key/轮询/结果提取/下载全部在文件内），只通过 nodes.base 固定接口与外界连接，前端自动渲染零改动。
---

# ComfyFlow 节点插件编写规范（黑盒自包含方案）

## 核心原则：一个节点 = 一个黑盒文件

1. 节点文件放在 comfyflow/server/nodes/<node_id>.py，**主要逻辑全部在文件内部**
2. 只允许 import：标准库、第三方通用库（requests 等）、nodes.base 固定接口
3. **禁止 import 任何项目内业务模块**（wuyin/deepseek/downloads/executor/main/store/runstore/其他节点）——smoke 测试 test_node_import_purity 会自动强制检查，违反即测试失败
4. 与外界交互只通过 nodes.base 的固定接口：NodePlugin / Param / Port / PluginContext / NodeError / register / DRY_* / DOWNLOADS_URL_PREFIX / OUTPUT_KINDS

这样每个节点可独立拷贝、独立调试、自由扩展（任何第三方库/任何复杂逻辑都允许写在文件内），
同时规范性由「固定接口 + 输出类型规范 + import 纯净测试」三者保证。

## 编写步骤

1. 在 comfyflow/server/nodes/ 新建 <node_id>.py
2. 按下方「文件内部结构」写全：常量区 → 私有辅助（key/请求/轮询/提取）→ 节点类
3. 在 nodes/__init__.py 的 import 列表追加一行
4. 在 tests/smoke.py 增加该节点的 dry_run 冒烟测试并跑通（含 import 纯净测试全绿）
5. 前端零改动（刷新页面节点库自动出现）

## 文件内部结构（按此模板，保证规范性）

[python]
# -*- coding: utf-8 -*-
"""
==========================================================
<节点名>节点插件 —— 完全自包含（黑盒）
==========================================================
只 import：标准库 + requests + nodes.base 固定接口。
本文件内含：接口地址、密钥读取、提交请求、结果查询轮询、结果提取。
不依赖任何其他项目模块。
==========================================================
"""
import os
import time
import requests
from nodes.base import NodeError, NodePlugin, Param, Port, PluginContext, register

# ---- 常量区：接口地址 / 密钥 / 状态标签 ----
SUBMIT_URL = "https://..."
DETAIL_URL = "https://.../detail"
DEFAULT_API_KEY = "..."
TIMEOUT = 30
STATUS_LABELS = {0: "排队中", 1: "生成中", 2: "成功", 3: "失败"}

# ---- 私有辅助：key / 请求 / 结果查询 / 提取（全部在本文件内） ----
def _api_key() -> str:
    return os.getenv("XXX_API_KEY", DEFAULT_API_KEY)

def _submit(payload: dict) -> dict:
    resp = requests.post(SUBMIT_URL, params={"key": _api_key()}, json=payload, timeout=TIMEOUT)
    resp.raise_for_status()
    return resp.json()

def _query(task_id: str) -> dict:
    resp = requests.get(DETAIL_URL, params={"key": _api_key(), "id": task_id}, timeout=TIMEOUT)
    resp.raise_for_status()
    return resp.json()

# ---- 节点类 ----
@register
class MyNode(NodePlugin):
    id = "my_node"
    name = "视频生成 · 可灵"
    color = "#34d399"
    group = "生成"
    desc = "提示词 → 可灵视频"
    params = [...]
    outputs = [Port("out_video", "video", "视频")]
    output_kind = "video"

    def run(self, ctx: PluginContext):
        ...  # 业务逻辑全部写在这里
        return {"out_video": url}, final_detail
[/python]

## 类属性规范

| 属性 | 必填 | 说明 |
|------|------|------|
| id | 是 | 唯一类型 id（工作流 JSON 中的 type，一经使用不可改名） |
| name | 是 | 前端显示名 |
| color | 是 | 节点主题色（十六进制） |
| group | 是 | 节点库分组：生成 / 优化 / 输出 / 其他 |
| desc | 否 | 节点库一句话描述 |
| params | 是 | Param 列表（输入端口 + 控件，见下） |
| outputs | 是 | Port 列表（输出端口；纯输出型节点可为空） |
| output_kind | 是 | 输出类型，必须属于 8 类输出规范（register 时校验） |
| features | 否 | 前端特化渲染：stream_text / result_box / save_list / chat_history |
| cacheable | 否 | 是否参与结果缓存；含对话历史/随机性的节点必须设为 False |

## Param 字段

Param(handle, field, label, widget, kind, required, default, options, rows, placeholder)

| 字段 | 说明 |
|------|------|
| handle | 端口唯一名，约定 in_xxx；与连线/种子注入键对应 |
| field | 节点 data 中的字段名；widget=none 时可为空串 |
| label | 端口行 + 控件标题 |
| widget | textarea / input / select（需 options）/ none（纯端口无控件） |
| kind | text / video / image（决定端口颜色与连线兼容性） |
| required | 必填性，严格按 API 文档：只有提示词类设为 True，其余可空走默认值 |
| default | 缺省值（ctx.param 空值兜底） |
| options | select 可选项 |
| option_hints | 选项 → 说明映射（dict）：前端自定义下拉框悬停选项时显示该说明 |
| group | 参数分组名（如「镜头参数」）：同组参数前端折叠展示，空串则不分组 |
| rows / placeholder | textarea 行数 / 占位提示 |

## PluginContext API（run(ctx) 内使用）

- ctx.param(handle, default="") -> str：取值优先级 上游连线输入 > 种子输入 > 节点内人工填写 > Param.default。所有参数一律经 ctx.param 取值
- ctx.resolve(handle) -> Any|None：纯端口取上游值；无则 None
- ctx.progress(phase, text)：推送运行进度（phase 如 submit/poll/stream/download）
- ctx.data：节点 data 的只读视图（dict）。对话历史等非端口数据经此传递，如 ctx.data.get("history")
- ctx.dry_run：演示模式标志，必须实现——为 True 时模拟执行（sleep + 返回 nodes.base 的 DRY_VIDEO_URL / DRY_IMAGE_URL），不调用真实 API

## 对话历史节点（类 DeepSeek 网页端多轮迭代）

需要多轮上下文的节点（如提示词优化）按以下模式实现：
1. 类属性：features 加 chat_history，cacheable = False（历史不同则结果不同，禁止命中缓存）
2. run() 内：history = ctx.data.get("history")（list，user/assistant 交替）
3. 请求时 messages = [system] + history + [本轮 user 消息]
4. 完成后把 assistant 回复追加进 history，随 raw 返回：raw["history"] = new_history
5. 前端自动把 raw.history 存回节点 data.history，并提供「清除对话」按钮（features.chat_history）

## 输出 8 类规范（OUTPUT_KINDS）

无论外部 API 怎么变，节点输出只能归入以下 8 类之一，执行器按类型组装事件、前端按类型渲染：

| output_kind | 含义 | 前端展示 |
|-------------|------|---------|
| json | 原始 JSON（完整接口响应） | result 折叠区 |
| text | 长文本（含流式） | 流式累积 + 文本框 |
| string | 短字符串（URL、id、键名） | 端口可连线 |
| number | 数字 | 端口可连线 |
| image | 图片网址 | 预览 + 点击真全屏 |
| video | 视频网址 | 播放器 + 全屏 |
| binary | 二进制文件（节点自行落盘，输出本地地址） | 下载 |
| array | 数组（多结果/多文件清单） | 列表展示（含 url 的 dict 按文件列表渲染） |

run() 返回约定：return (outputs, raw)
- outputs：{输出端口handle: 值}；array 类约定 {"out_items": [条目列表]}
- raw：接口返回的原始 JSON（生成节点传结果查询接口的完整响应），无则 None
- 可预期错误一律 raise NodeError("中文原因")

## 多输出端口节点（如 视频 + URL）

同一个结果可以暴露成多个输出端口，供不同下游使用：
例如视频端口给「输出保存」预览/下载，URL 端口（string 类）给 MiniMax 的首帧图/尾帧图等文本参数。

1. outputs 按顺序声明多个 Port，**第一个端口决定前端主预览与事件类型**，其余端口顺序排列在其下方
2. run() 的 outputs 字典里给每个端口都写上值（可以同值）：return {"out_video": url, "out_url": url}, final
3. URL 类端口用 kind="text"（即 string 类输出），才能与 in_first_frame 等文本参数互连
4. dry_run 分支同样要返回全部端口（用 DRY_* 常量）
5. 结果缓存会自动保存完整 outputs 字典，缓存命中时下游各端口都能取到值，无需额外处理

示例：

[python]
    outputs = [
        Port("out_video", "video", "视频"),   # 主输出：前端预览、事件类型
        Port("out_url", "text", "URL"),       # 附加输出：网址，可接文本参数
    ]
    output_kind = "video"

    def run(self, ctx):
        ...
        return {"out_video": url, "out_url": url}, final
[/python]

## 完整示例：可灵视频生成节点（自包含黑盒，可直接改造成你的接口）

[python]
# comfyflow/server/nodes/kling.py —— 完全自包含，直接照此结构写你的接口
import os
import time
import requests
from nodes.base import DRY_VIDEO_URL, NodeError, NodePlugin, Param, Port, PluginContext, register

SUBMIT_URL = "https://api.example.com/v1/video_generation"
DETAIL_URL = "https://api.example.com/v1/task"
DEFAULT_API_KEY = "你的默认key"
TIMEOUT = 30
STATUS_LABELS = {0: "排队中", 1: "生成中", 2: "成功", 3: "失败"}

def _api_key() -> str:
    return os.getenv("KLING_API_KEY", DEFAULT_API_KEY)

def _submit(payload: dict) -> dict:
    resp = requests.post(SUBMIT_URL, params={"key": _api_key()}, json=payload, timeout=TIMEOUT)
    resp.raise_for_status()
    return resp.json()

def _query(task_id: str) -> dict:
    resp = requests.get(DETAIL_URL, params={"key": _api_key(), "id": task_id}, timeout=TIMEOUT)
    resp.raise_for_status()
    return resp.json()

def _extract_video_url(detail: dict):
    data = detail.get("data") or {}
    for key in ("result", "video_url", "url"):
        value = data.get(key)
        if isinstance(value, str) and value.startswith("http"):
            return value
    return None

@register
class KlingNode(NodePlugin):
    id = "kling"
    name = "视频生成 · 可灵"
    color = "#34d399"
    group = "生成"
    desc = "提示词 → 可灵视频"
    params = [
        Param("in_prompt", "prompt", "提示词", "textarea", required=True, rows=4,
              placeholder="输入视频提示词，或从上游节点连线输入…"),
        Param("in_ratio", "ratio", "比例", "select", default="16:9",
              options=["16:9", "9:16", "1:1"]),
        Param("in_duration", "duration", "时长(秒)", "select", default="5",
              options=["5", "10"]),
    ]
    outputs = [Port("out_video", "video", "视频")]
    output_kind = "video"

    def run(self, ctx: PluginContext):
        prompt = ctx.param("in_prompt")
        if not prompt.strip():
            raise NodeError("提示词为空")

        if ctx.dry_run:
            ctx.progress("submit", "（DryRun）提交可灵任务…")
            time.sleep(1.2)
            ctx.progress("poll", "（DryRun）生成中…")
            time.sleep(1.8)
            return {"out_video": DRY_VIDEO_URL}, {"dry_run": True}

        resp = _submit({"prompt": prompt, "ratio": ctx.param("in_ratio"),
                        "duration": ctx.param("in_duration")})
        if resp.get("code") != 200:
            raise NodeError(f"提交失败：{resp.get("msg", "未知错误")}")
        task_id = (resp.get("data") or {}).get("id")
        if not task_id:
            raise NodeError("提交成功但未返回任务 id")
        ctx.progress("submit", f"已提交任务 {task_id}")

        final = None
        for i in range(60):
            detail = _query(task_id)
            status = (detail.get("data") or {}).get("status")
            ctx.progress("poll", f"任务状态：{STATUS_LABELS.get(status, status)}")
            if status in (2, 3):
                final = detail
                break
            time.sleep(5 if i < 3 else 10)
        if final is None:
            raise NodeError("轮询超时")
        if (final.get("data") or {}).get("status") != 2:
            raise NodeError(f"生成失败：{str(final.get("msg", ""))[:120]}")
        url = _extract_video_url(final)
        if not url:
            raise NodeError("生成完成但无法提取视频地址")
        return {"out_video": url}, final
[/python]

## 检查清单（提交前逐项确认）

- [ ] 只 import：标准库 / 第三方通用库 / nodes.base（test_node_import_purity 必须通过）
- [ ] @register 已加，__init__.py 已 import；GET /api/nodes 能返回该节点
- [ ] output_kind 属于 8 类输出规范
- [ ] required 严格按 API 文档（仅提示词必填）
- [ ] dry_run 分支已实现且不调真实 API
- [ ] 错误全部用 NodeError，消息为中文、可读
- [ ] 参数取值全部走 ctx.param / ctx.resolve
- [ ] smoke.py 新增该节点 dry_run 用例，全量测试通过
- [ ] 前端未改动任何代码
- [ ] 工作流兼容：不改已有节点的 id / handle / 字段名