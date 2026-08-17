# -*- coding: utf-8 -*-
"""验证 8000 端口静态托管 + 代理对外部 API 的影响"""
import os
import re
import sys

import requests

os.environ["NO_PROXY"] = "*"
os.environ["no_proxy"] = "*"

r = requests.get("http://127.0.0.1:8000/", timeout=5)
print("GET / ->", r.status_code, "len", len(r.text))
print(r.text[:160].replace("\n", " "))

m = re.search(r"assets/([^\"]+)", r.text)
if m:
    r2 = requests.get(f"http://127.0.0.1:8000/assets/{m.group(1)}", timeout=5)
    print("asset ->", r2.status_code, r2.headers.get("content-type"))

# 经代理访问外部 API（不设 NO_PROXY）
for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
    os.environ.pop(k, None)
try:
    r3 = requests.get("https://api.deepseek.com/", timeout=20)
    print("via-proxy deepseek ->", r3.status_code)
except Exception as e:
    print("via-proxy deepseek -> ERROR", type(e).__name__, str(e)[:120])
    sys.exit(1)
