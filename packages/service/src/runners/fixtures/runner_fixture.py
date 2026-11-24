# SPDX-License-Identifier: AGPL-3.0-only
# 测试用的 Python 夹具运行器（#2059）：官方 mcp Python SDK（2.x 的 MCPServer）几行写成一个数据集 py.table，经 stdio 说话。
# 只给 runners/python-runner.test.ts 用；机器上没有 Python 或没装 mcp 包时那个测试整个跳过。
import asyncio

from mcp.server.mcpserver import Context, MCPServer

AS_OF = 1_700_000_000_000
FIELDS = [
    {"name": "code", "label": "Code", "type": "text", "role": "key"},
    {"name": "score", "label": "Score", "type": "number", "unit": "points", "role": "value"},
]

server = MCPServer("py-fixture")


@server.tool(meta={"katana/dataset": {"id": "test.table", "name": "Python table", "fields": FIELDS}})
async def table(ctx: Context, steps: int = 2) -> dict:
    """a table computed in Python, with progress"""
    for step in range(1, steps + 1):
        await asyncio.sleep(0.02)
        await ctx.report_progress(step, steps, f"step {step}")
    return {
        "asOf": AS_OF,
        "availableAt": AS_OF + 1000,
        "fields": FIELDS,
        "rows": [{"code": "X", "score": 1.5}, {"code": "Y", "score": 2.5}],
    }


server.run("stdio")
