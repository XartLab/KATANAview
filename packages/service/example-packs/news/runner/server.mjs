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
      /** 只要带这些标的的新闻，逗号分隔，写成「代码.场所」（600519.XSHG、AAPL.XNAS）；服务按条目或它所在组的任一成员命中（server/feed/params.ts）。 */
      symbol: z
        .string()
        .max(512)
        .regex(/^[a-z0-9][a-z0-9.-]*\.[a-z]{3,12}(,[a-z0-9][a-z0-9.-]*\.[a-z]{3,12})*$/i)
        .optional(),
      /** 排序时间的范围，毫秒 epoch；from 含、to 不含，from 须早于 to（服务不合就回 400，原因进错误信息）。 */
      from: z.number().int().min(0).optional(),
      to: z.number().int().min(0).optional(),
      /** 上一页返回的 nextCursor，原样传回。 */
      cursor: z
        .string()
        .max(1024)
        .regex(/^[A-Za-z0-9_-]+$/)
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
  async ({ limit, source, symbol, from, to, cursor }) => {
    const base = baseUrl()
    const parsed = parseFeed(await fetchFeed(base, { limit: limit ?? LIMIT_MAX, source, symbol, from, to, cursor }))
    const rows = parsed.rows
    const now = Date.now()
    return {
      structuredContent: {
        asOf: asOfOf(rows, now),
        availableAt: now,
        fields: FIELDS,
        rows,
        // 宿主只留 rows 与 source，游标也写进 source.incomplete；这里单列是给直接调工具的人
        nextCursor: parsed.nextCursor,
        source: {
          provider: providerOf(base),
          fallback: false,
          ...(incompleteOf(parsed) ? { incomplete: incompleteOf(parsed) } : {}),
        },
      },
      content: [
        { type: 'text', text: `${rows.length} rows${parsed.nextCursor ? `, next cursor ${parsed.nextCursor}` : ''}` },
      ],
    }
  },
)
await server.connect(new StdioServerTransport())
