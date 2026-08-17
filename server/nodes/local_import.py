# -*- coding: utf-8 -*-
"""
==========================================================
本地导入节点插件 —— 完全自包含（黑盒）
==========================================================
只 import：标准库 + requests + nodes.base 固定接口。
用户在节点上选择本地图片/视频，前端上传到 /api/upload（uploads/ 目录），
把返回的 {url,kind,name,size} 写入节点 data.imported；
本节点 run() 将其作为输出（out_image / out_video 端口）供下游使用。
==========================================================
"""

from nodes.base import NodeError, NodePlugin, Param, Port, register


@register
class LocalImportNode(NodePlugin):
    id = "local_import"
    name = "本地导入 · 图片/视频"
    color = "#f472b6"
    group = "输入"
    desc = "从本地导入图片/视频作为节点输出"
    params = []
    outputs = [
        Port("out_image", "image", "图片"),
        Port("out_video", "video", "视频"),
    ]
    output_kind = "array"
    features = {"local_import": True, "import_list": True}

    def run(self, ctx):
        items = ctx.data.get("imported") or []
        if not items:
            raise NodeError("尚未导入任何文件：点击节点上的「选择图片/视频」上传")
        if ctx.dry_run:
            return {"out_image": "", "out_video": ""}, {"dry_run": True, "imported": items}
        out = {}
        for it in items:
            url = it.get("url", "")
            if it.get("kind") == "image" and not out.get("out_image"):
                out["out_image"] = url
            elif it.get("kind") == "video" and not out.get("out_video"):
                out["out_video"] = url
        return out, {"imported": items}