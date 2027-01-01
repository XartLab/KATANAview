// SPDX-License-Identifier: MIT
// A minimal out-of-process runner: an MCP server on stdio that hands the platform one dataset table.
// The platform starts one process per call (see docs/contributing/packs.md, "Runners"). The tool's `_meta["katana/dataset"]` declares the dataset;
// the result's `structuredContent` is the table: { asOf, availableAt, fields, rows }.
// Dependencies: @modelcontextprotocol/server and zod (add them to your package.json when you move this folder to the pack root).
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'

const fields = [
  { name: 'symbol', label: 'Symbol', type: 'text', role: 'key' },
  { name: 'score', label: 'Score', type: 'number', role: 'value' },
]

const createServer = () => {
  const server = new McpServer({ name: '{{id}}-runner', version: '0.1.0' })
  server.registerTool(
    'scores',
    {
      description: 'a demo score per symbol',
      inputSchema: z.object({ symbol: z.string().optional() }),
      _meta: { 'katana/dataset': { id: '{{id}}.scores', name: '{{name}} scores', fields } },
    },
    async ({ symbol }) => {
      const now = Date.now()
      // Replace this with your real computation. `asOf` is the moment the data describes; `availableAt` is when it could be known.
      const rows = [{ symbol: symbol ?? '600519.XSHG', score: 1 }]
      return {
        structuredContent: { asOf: now, availableAt: now, fields, rows },
        content: [{ type: 'text', text: 'ok' }],
      }
    },
  )
  return server
}

serveStdio(createServer)
