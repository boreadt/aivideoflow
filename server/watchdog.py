# -*- coding: utf-8 -*-
"""
==========================================================
uvicorn 看门狗：后台守护服务，崩溃/退出后 3 秒自动重启。
日志追加写入 server/server.log（不占控制台）。
==========================================================
"""

import subprocess
import sys
import time
from pathlib import Path

BASE = Path(__file__).resolve().parent
LOG = BASE / "server.log"


def main() -> None:
    with open(LOG, "a", encoding="utf-8") as log:
        while True:
            log.write("\n[watchdog] 启动 uvicorn %s\n" % time.strftime("%Y-%m-%d %H:%M:%S"))
            log.flush()
            proc = subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "main:app",
                 "--host", "127.0.0.1", "--port", "8000"],
                cwd=str(BASE),
                stdout=log,
                stderr=subprocess.STDOUT,
            )
            code = proc.wait()
            log.write("[watchdog] uvicorn 退出码 %s，3 秒后重启\n" % code)
            log.flush()
            time.sleep(3)


if __name__ == "__main__":
    main()