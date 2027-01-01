// SPDX-License-Identifier: MIT
// UZI 运行器：stdio 上的 MCP 服务，四个工具各交一张数据集表（uzi.consensus、uzi.valuation、uzi.catalysts、uzi.lhb）。
// 一个调用一个进程（平台起的）；每张表都带来源（UZI-Skill 与钉死的提交）与时点（raw_data.json 的 fetched_at，没有就取文件时间）。
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'
import { BUILDERS, FIELDS, fetchedAt } from './map.mjs'
import { loadReports, PINNED_COMMIT, SYMBOL_PATTERN } from './uzi.mjs'

const NAMES = {
  consensus: 'UZI judge consensus by school',
  valuation: 'UZI valuation summary',
  catalysts: 'UZI catalyst calendar',
  lhb: 'UZI dragon-tiger seats',
}

// serveStdio 每个连接从工厂取一个实例：现代客户端（2026-07-28）先 server/discover 探针再正式连，
// 老（2025-11-25）客户端直接 initialize；两个时代的 tools/call 与 katana/dataset _meta 形状相同，业务行为不变。
function makeServer() {
  const server = new McpServer({ name: 'uzi-runner', version: '0.1.0' }, { capabilities: { tools: {} } })
  for (const key of Object.keys(BUILDERS)) {
    server.registerTool(
      key,
      {
        description: NAMES[key],
        inputSchema: { symbol: z.string().regex(SYMBOL_PATTERN) },
        _meta: { 'katana/dataset': { id: `uzi.${key}`, name: NAMES[key], fields: FIELDS[key] } },
      },
      async ({ symbol }) => {
        const { raw, panel, fileTime, pinned } = await loadReports(symbol)
        const asOf = fetchedAt(raw) ?? fileTime
        const rows = BUILDERS[key](raw, panel, symbol)
        return {
          structuredContent: {
            asOf,
            availableAt: Math.max(asOf, Date.now()),
            fields: FIELDS[key],
            rows,
            source: {
              provider: pinned ? `UZI-Skill@${PINNED_COMMIT.slice(0, 8)}` : 'UZI-Skill (revision not verified)',
              fallback: false,
            },
          },
          content: [{ type: 'text', text: `${rows.length} rows` }],
        }
      },
    )
  }
  return server
}

serveStdio(makeServer)
