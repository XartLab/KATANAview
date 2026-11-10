# SPDX-License-Identifier: AGPL-3.0-only
"""WebSocket 服务：桥开端口，KATANA 的本机服务去连（照外部引擎桥 v1 的做法，docs/architecture/trading/engines.md）。

一条连接：第一帧 auth（token 不对就断开）→ 桥回 hello → 之后服务发命令（snapshot、limits、order、cancel），桥回同 id 的回答；
xtquant 的推送（资产、持仓、委托、成交、连接状态）作为 event 帧推给所有已认证的连接。
"""

from __future__ import annotations

import asyncio
import json
from typing import Any

from .core import BridgeCore


class BridgeServer:
    def __init__(self, core: BridgeCore):
        self.core = core
        self._clients: set[Any] = set()
        self._loop: asyncio.AbstractEventLoop | None = None

    def push_from_thread(self, kind: str, data: dict[str, Any]) -> None:
        """xtquant 的回调线程里调：切回事件循环再广播。"""
        if self._loop is not None:
            self._loop.call_soon_threadsafe(lambda: asyncio.ensure_future(self._broadcast(kind, data)))

    async def _broadcast(self, kind: str, data: dict[str, Any]) -> None:
        text = json.dumps(self.core.next_event(kind, data), ensure_ascii=False)
        for client in list(self._clients):
            try:
                await client.send(text)
            except Exception:
                self._clients.discard(client)

    async def handler(self, websocket: Any) -> None:
        try:
            first = json.loads(await asyncio.wait_for(websocket.recv(), timeout=10))
        except Exception:
            await websocket.close()
            return
        hello = self.core.authenticate(first if isinstance(first, dict) else {})
        if hello is None:
            await websocket.send(json.dumps({"type": "error", "code": "unauthorized", "message": "token 不对"}))
            await websocket.close()
            return
        await websocket.send(json.dumps(hello))
        self._clients.add(websocket)
        try:
            async for text in websocket:
                try:
                    frame = json.loads(text)
                except ValueError:
                    continue
                if not isinstance(frame, dict):
                    continue
                # xtquant 的调用是阻塞的，放线程里跑，别卡住推送
                reply = await asyncio.get_running_loop().run_in_executor(None, self.core.handle, frame)
                await websocket.send(json.dumps(reply, ensure_ascii=False))
        finally:
            self._clients.discard(websocket)

    async def serve(self, host: str, port: int) -> None:
        import websockets  # 只有真起桥才要这个包；单测不引它

        self._loop = asyncio.get_running_loop()
        async with websockets.serve(self.handler, host, port):
            await asyncio.Future()
