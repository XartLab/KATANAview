// SPDX-License-Identifier: MIT
// 新闻运行器：stdio 上的 MCP 服务，一个工具交一张数据集表 news.feed。
// 它自己不抓新闻：向一台自建的新闻服务（newsnow 的 fork）要已经采好、存好的时间流。服务的地址由清单里的环境变量 NEWSNOW_URL 给。
// 取不到就抛错，不回空表冒充「没有新闻」（决策记录 0005）。
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { FIELDS, asOfOf, incompleteOf, parseFeed } from './map.mjs'

const NAME = 'News time stream'
/** 新闻服务一页最多给这么多（newsnow fork 的 FEED_LIMIT_MAX）。 */
const LIMIT_MAX = 200

function baseUrl() {
  const raw = process.env.NEWSNOW_URL
  if (!raw) throw new Error('NEWSNOW_URL is not set')
  return raw.replace(/\/+$/, '')
}

const server = new McpServer({ name: 'news-runner', version: '0.1.0' })
server.registerTool(
  'feed',
  {
    description: NAME,
    inputSchema: {
      limit: z.number().int().min(1).max(LIMIT_MAX).optional(),
      /** 只要这几个来源，逗号分隔（新闻服务的来源编号，如 jin10,cls-telegraph）。 */
      source: z
        .string()
        .max(512)
        .regex(/^[a-z0-9_-]+(,[a-z0-9_-]+)*$/i)
        .optional(),
    },
    _meta: { 'katana/dataset': { id: 'news.feed', name: NAME, fields: FIELDS } },
  },
  async ({ limit, source }) => {
    const url = new URL(`${baseUrl()}/api/feed`)
    url.searchParams.set('limit', String(limit ?? LIMIT_MAX))
    if (source) url.searchParams.set('source', source)
    const response = await fetch(url)
    if (!response.ok) throw new Error(`news service answered ${response.status}`)
    const parsed = parseFeed(await response.json())
    const rows = parsed.rows
    const now = Date.now()
    return {
      structuredContent: {
        asOf: asOfOf(rows, now),
        availableAt: now,
        fields: FIELDS,
        rows,
        source: {
          provider: `newsnow fork at ${url.host}`,
          fallback: false,
          ...(incompleteOf(parsed) ? { incomplete: incompleteOf(parsed) } : {}),
        },
      },
      content: [{ type: 'text', text: `${rows.length} rows` }],
    }
  },
)
await server.connect(new StdioServerTransport())
