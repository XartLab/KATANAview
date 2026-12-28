#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// 重新生成 MCP 工具契约 docs/architecture/mcp-tools.contract.json（#3049，对齐 TSP O05）。
// 契约从页面里的工具表（src/agent/ops.ts → builtin-tools.ts 的 mcpToolContract）生成；工具表引了 Lingui 的宏等只有 Vite 能转的东西，
// Node 直接加载不了，所以由守它的快照测试（src/agent/mcp-contract.test.ts）带 -u 来写文件：生成与校验是同一段代码，不会两边对不上。
import { spawnSync } from 'node:child_process'

const result = spawnSync('pnpm', ['exec', 'vp', 'test', 'run', 'src/agent/mcp-contract.test.ts', '-u'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
})
process.exit(result.status ?? 1)
