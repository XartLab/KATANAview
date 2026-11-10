# SPDX-License-Identifier: AGPL-3.0-only
"""审计日志：每条下单、撤单命令先写进这个文件（落盘）再交给 QMT；写不进去就不发。一行一条 JSON，只追加。"""

from __future__ import annotations

import json
import os
import threading
from typing import Any, Callable


class AuditLog:
    def __init__(self, path: str | None, clock: Callable[[], int]):
        self._path = path
        self._clock = clock
        self._lock = threading.Lock()

    def write(self, kind: str, **fields: Any) -> None:
        """写一行并 fsync；失败抛 OSError，由调用方拒绝这条命令。令牌本身不记（记 nonce 前缀就够对账）。"""
        if self._path is None:
            return
        record = {"at": self._clock(), "kind": kind, **fields}
        line = json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n"
        with self._lock, open(self._path, "a", encoding="utf-8") as handle:
            handle.write(line)
            handle.flush()
            os.fsync(handle.fileno())
