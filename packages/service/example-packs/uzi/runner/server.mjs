// SPDX-License-Identifier: MIT
// UZI 运行器：stdio 上的 MCP 服务，四个工具各交一张数据集表（uzi.consensus、uzi.valuation、uzi.catalysts、uzi.lhb）。
// 一个调用一个进程（平台起的）；每张表都带来源（UZI-Skill 与钉死的提交）与时点（raw_data.json 的 fetched_at，没有就取文件时间）。
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { BUILDERS, FIELDS, fetchedAt } from './map.mjs'
import { loadReports, PINNED_COMMIT, SYMBOL_PATTERN } from './uzi.mjs'

const NAMES = {
  consensus: 'UZI judge consensus by school',
  valuation: 'UZI valuation summary',
  catalysts: 'UZI catalyst calendar',
  lhb: 'UZI dragon-tiger seats',
}

const server = new McpServer({ name: 'uzi-runner', version: '0.1.0' })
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
await server.connect(new StdioServerTransport())
