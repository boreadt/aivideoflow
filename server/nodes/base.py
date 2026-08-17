# -*- coding: utf-8 -*-
"""
==========================================================
nodes/base.py — 节点插件基类、参数/端口描述、注册表与运行上下文
==========================================================
插件编写规范见 comfyflow/skills/node-plugin-spec/SKILL.md。

核心约定：
    1. 每个插件一个文件，放在 server/nodes/ 下，继承 NodePlugin 并用 @register 注册
    2. params 同时描述输入端口与前端控件（widget），前端据此零改动自动渲染
    3. run(ctx) 返回 (outputs: {输出端口handle: 值}, raw: 原始JSON或None)
    4. 可预期错误一律 raise NodeError；必须支持 dry_run（演示模式，不调真实 API）
==========================================================
"""

from typing import Any, Callable, Dict, List, Optional

# 演示模式（dry_run）使用的示例媒体
DRY_VIDEO_URL = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4"
DRY_IMAGE_URL = "https://interactive-examples.mdn.mozilla.net/media/cc0-images/grapefruit-slice-332-332.jpg"

# 输出类型规范：无论外部 API 怎么变，节点输出只能归入以下 8 类，
# 执行器按类型统一组装事件，前端按类型统一渲染。
#   json    — 原始 JSON（完整接口响应，展示在 result 折叠区）
#   text    — 长文本（含流式累积）
#   string  — 短字符串（URL、id、键名等）
#   number  — 数字
#   image   — 图片网址（预览 + 点击全屏）
#   video   — 视频网址（播放器 + 全屏）
#   binary  — 二进制文件（节点自行落盘，输出本地可访问地址）
#   array   — 数组（多结果/多文件清单；元素为含 url 的 dict 时按文件列表渲染）
OUTPUT_KINDS = {"json", "text", "string", "number", "image", "video", "binary", "array"}

# 输出保存类节点写入本地下载目录后，回给前端的相对地址前缀（main.py 挂载同路径）
DOWNLOADS_URL_PREFIX = "/downloads"


class NodeError(Exception):
    """节点级可预期错误（提示词为空、上游失败、API 返回错误等）。

    可选携带 raw（接口返回的原始 JSON）——生成失败时也把完整原始返回
    回传给前端 result 折叠区，便于排查。
    """

    def __init__(self, message: str, raw: Any = None):
        super().__init__(message)
        self.raw = raw


class Port:
    """输出端口描述。"""

    def __init__(self, handle: str, kind: str, label: str):
        self.handle = handle
        self.kind = kind          # text / video / image
        self.label = label

    def to_dict(self) -> Dict[str, Any]:
        return {"handle": self.handle, "kind": self.kind, "label": self.label}


class Param:
    """参数 = 输入端口 + 前端控件描述。

    widget 取值：
        textarea — 多行文本输入
        input    — 单行文本输入
        select   — 下拉选择（须提供 options）
        chips    — 选项块平铺直接点选（须提供 options；多行列网格）
        none     — 仅端口，无人工输入控件（如输出保存节点的视频/图片端口）
    kind 取值：text / video / image（决定端口颜色与连线兼容性）
    """

    WIDGETS = {"textarea", "input", "select", "chips", "none"}
    KINDS = {"text", "video", "image"}

    def __init__(
        self,
        handle: str,
        field: str,
        label: str,
        widget: str,
        kind: str = "text",
        required: bool = False,
        default: str = "",
        options: Optional[List[str]] = None,
        rows: Optional[int] = None,
        placeholder: str = "",
        option_hints: Optional[Dict[str, str]] = None,
        group: str = "",
    ):
        if widget not in self.WIDGETS:
            raise ValueError(f"非法 widget '{widget}'，可选 {self.WIDGETS}")
        if kind not in self.KINDS:
            raise ValueError(f"非法 kind '{kind}'，可选 {self.KINDS}")
        self.handle = handle
        self.field = field        # 节点 data 中的字段名；widget=none 时可为空串
        self.label = label
        self.widget = widget
        self.kind = kind
        self.required = required
        self.default = default
        self.options = options or []
        self.rows = rows
        self.placeholder = placeholder
        # 选项 → 说明映射（前端悬停下拉选项时显示提示）
        self.option_hints = option_hints or {}
        # 参数分组名（前端折叠展示；空串 = 不分组）
        self.group = group

    def to_dict(self) -> Dict[str, Any]:
        d: Dict[str, Any] = {
            "handle": self.handle,
            "field": self.field,
            "label": self.label,
            "widget": self.widget,
            "kind": self.kind,
            "required": self.required,
            "default": self.default,
        }
        if self.options:
            d["options"] = self.options
        if self.option_hints:
            d["option_hints"] = self.option_hints
        if self.group:
            d["group"] = self.group
        if self.rows:
            d["rows"] = self.rows
        if self.placeholder:
            d["placeholder"] = self.placeholder
        return d


class PluginContext:
    """插件运行上下文。取值优先级：上游连线输入 > 种子输入 > 节点内人工填写 > 默认值。"""

    def __init__(
        self,
        dry_run: bool,
        resolve: Callable[[str], Any],
        param: Callable[[str, str], str],
        progress: Callable[[str, str], None],
        data: Optional[Dict[str, Any]] = None,
    ):
        self.dry_run = dry_run
        self._resolve = resolve
        self._param = param
        self._progress = progress
        # 节点 data 的只读视图（对话历史等非端口数据经此传递）
        self.data: Dict[str, Any] = data or {}

    def resolve(self, handle: str) -> Any:
        """取端口的上游值（含种子输入）；无则返回 None。"""
        return self._resolve(handle)

    def param(self, handle: str, default: str = "") -> str:
        """取参数值：上游/种子 > 人工填写 > 参数默认值。"""
        return self._param(handle, default)

    def progress(self, phase: str, text: str) -> None:
        """推送运行进度（显示在节点状态行）。"""
        self._progress(phase, text)


# ================================================================
#  注册表
# ================================================================

REGISTRY: Dict[str, "NodePlugin"] = {}


class NodePlugin:
    """节点插件基类。子类覆盖类属性与 run()。"""

    id: str = ""                # 唯一类型 id（决定工作流 JSON 中的 type，不可改名）
    name: str = ""              # 前端显示名
    color: str = "#64748b"      # 节点主题色
    group: str = "其他"          # 节点库分组（生成/优化/输出/…）
    desc: str = ""              # 节点库一句话描述
    params: List[Param] = []    # 输入参数（端口 + 控件）
    outputs: List[Port] = []    # 输出端口
    output_kind: str = "text"   # 输出类型（8 类之一，见 OUTPUT_KINDS），register 时校验
    features: Dict[str, bool] = {}  # 前端特化渲染：stream_text / result_box / save_list / chat_history
    cacheable: bool = True       # 是否参与结果缓存（含对话历史的节点应设为 False）

    @classmethod
    def spec(cls) -> Dict[str, Any]:
        """前端元数据（GET /api/nodes 返回内容）。"""
        return {
            "id": cls.id,
            "name": cls.name,
            "color": cls.color,
            "group": cls.group,
            "desc": cls.desc,
            "params": [p.to_dict() for p in cls.params],
            "outputs": [p.to_dict() for p in cls.outputs],
            "output_kind": cls.output_kind,
            "features": cls.features,
        }

    def run(self, ctx: PluginContext):
        """执行节点。返回 (outputs, raw)：
        outputs — {输出端口handle: 值}（array 类约定 {"out_items": [条目列表]}）
        raw — 接口返回的原始 JSON（无则 None），展示在节点 result 折叠区
        """
        raise NotImplementedError


def register(cls):
    """类装饰器：注册插件（校验必填属性与输出类型合法性）。"""
    if not cls.id:
        raise ValueError(f"插件 {cls.__name__} 必须定义 id")
    if not cls.name:
        raise ValueError(f"插件 {cls.id} 必须定义 name")
    if cls.output_kind not in OUTPUT_KINDS:
        raise ValueError(
            f"插件 {cls.id} 的 output_kind '{cls.output_kind}' 非法，可选 {sorted(OUTPUT_KINDS)}")
    if cls.id in REGISTRY:
        raise ValueError(f"插件 id 重复：{cls.id}")
    REGISTRY[cls.id] = cls
    return cls


def get_plugin(node_id: str) -> Optional["NodePlugin"]:
    return REGISTRY.get(node_id)


def get_all_plugins() -> List["NodePlugin"]:
    return list(REGISTRY.values())


def all_specs() -> List[Dict[str, Any]]:
    return [p.spec() for p in REGISTRY.values()]
