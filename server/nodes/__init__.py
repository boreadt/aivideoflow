# -*- coding: utf-8 -*-
"""
==========================================================
nodes 包 — import 本包即自动加载并注册全部节点插件
==========================================================
新增节点：在 server/nodes/ 下新建 <你的节点>.py（见 skills 规范），
并在此处追加一行 import 即可。
==========================================================
"""

from nodes.base import (
    NodeError,
    NodePlugin,
    Param,
    Port,
    PluginContext,
    all_specs,
    get_all_plugins,
    get_plugin,
)

# 触发各插件模块的 @register（顺序无关紧要）
from nodes import firstframe, google_omni, gptimage, local_import, minimax, prompt, save_output, sora2, wan  # noqa: E402,F401
