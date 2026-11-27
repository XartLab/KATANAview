// SPDX-License-Identifier: MIT
// 新闻运行器：stdio 上的 MCP 服务，一个工具交一张数据集表 news.feed。
// 它自己不抓新闻：向一台自建的新闻服务（newsnow 的 fork）要已经采好、存好的时间流。服务的地址由清单里的环境变量 NEWSNOW_URL 给。
// 取不到就抛错，不回空表冒充「没有新闻」（决策记录 0005）。
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { LIMIT_MAX, baseUrl, fetchFeed, providerOf } from './client.mjs'
import { FIELDS, asOfOf, incompleteOf, parseFeed } from './map.mjs'

const NAME = 'News time stream'
const server = new McpServer({ name: 'news-runner', version: '0.1.0' })
server.registerTool(
  'feed',
  {
    description: NAME,
    inputSchema: {
      limit: z.number().int().min(1).max(LIMIT_MAX).optional(),
      /**
       * 只要这几个来源，逗号分隔（新闻服务的来源编号，如 jin10,cls-telegraph）。用户订阅源的编号是 user:<slug>，
       * 服务还认带 * 的前缀（user:*），所以冒号与星号放行（server/registry/registry.ts、server/feed/params.ts，提交 06acca5）。
       * 值只进查询串（URLSearchParams），不进路径。
       */
      source: z
        .string()
        .max(512)
        .regex(/^[a-z0-9_:*-]+(,[a-z0-9_:*-]+)*$/i)
        .optional(),
    },
    _meta: {
      'katana/dataset': {
        id: 'news.feed',
        name: NAME,
        fields: FIELDS,
        // 新闻是一件件发生过的事、按时刻读，不是一张对象表：0058 的 event 形状（「新闻流与新闻情绪」就是它的例子）
        shape: 'event',
        // 服务一分钟采集一次（见 README 里 ttlMs 的依据），界面按这个间隔重取；不写就当「只取一次」
        refresh: { kind: 'interval', seconds: 60 },
      },
    },
  },
  async ({ limit, source }) => {
    const base = baseUrl()
    const parsed = parseFeed(await fetchFeed(base, { limit: limit ?? LIMIT_MAX, source }))
    const rows = parsed.rows
    const now = Date.now()
    return {
      structuredContent: {
        asOf: asOfOf(rows, now),
        availableAt: now,
        fields: FIELDS,
        rows,
        source: {
          provider: providerOf(base),
          fallback: false,
          ...(incompleteOf(parsed) ? { incomplete: incompleteOf(parsed) } : {}),
        },
      },
      content: [{ type: 'text', text: `${rows.length} rows` }],
    }
  },
)
await server.connect(new StdioServerTransport())
