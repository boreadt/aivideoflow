# -*- coding: utf-8 -*-
"""验证输出保存节点的真实下载 + /downloads 静态服务（节点自包含黑盒）"""
import os
import sys

import requests

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "server"))
from nodes.save_output import _download_file  # noqa: E402

os.environ["NO_PROXY"] = "*"
os.environ["no_proxy"] = "*"

print("下载 MDN 示例视频…")
info = _download_file(
    "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
    "video",
)
print("info:", info)
assert info["name"].endswith(".mp4"), "扩展名应为 .mp4"
assert info["size"] > 1000, "文件应非空"

r = requests.get(f"http://127.0.0.1:8000{info['url']}", timeout=10)
print("serve ->", r.status_code, r.headers.get("content-type"), f"{len(r.content)} bytes")
assert r.status_code == 200
assert len(r.content) == info["size"]
print("下载+服务 链路 PASS")
