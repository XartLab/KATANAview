// SPDX-License-Identifier: MIT
// 新闻运行器：stdio 上的 MCP 服务，四个工具各交一张数据集表：news.feed（时间流）、news.days（按交易日的条数分布）、
// news.themes（一个交易日的新闻按题材拆行）、news.meta（影响类型表与模型配没配）。
// 它自己不抓新闻：向一台自建的新闻服务（newsnow 的 fork）要已经采好、存好的结果。服务的地址由清单里的环境变量 NEWSNOW_URL 给。
// 取不到就抛错，不回空表冒充「没有新闻」（决策记录 0005）。
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { LIMIT_MAX, PAGES_MAX, baseUrl, fetchDays, fetchFeed, fetchMeta, providerOf } from './client.mjs'
import {
  DAYS_FIELDS,
  FIELDS,
  META_FIELDS,
  THEMES_FIELDS,
  asOfOf,
  incompleteOf,
  parseDays,
  parseFeed,
  parseMeta,
  themeRows,
} from './map.mjs'
import { daysParams, feedParams, themesParams } from './params.mjs'

// serveStdio 每个连接从工厂取一个实例：现代客户端（2026-07-28）先 server/discover 探针再正式连，
// 老（2025-11-25）客户端直接 initialize；两个时代的 tools/call 与 katana/dataset _meta 形状相同，业务行为不变。
function makeServer() {
  const server = new McpServer({ name: 'news-runner', version: '0.2.0' }, { capabilities: { tools: {} } })

  /** 一张表的返回：宿主只留 rows 与 source，所以不全的话写进 source.incomplete。 */
  function table({ base, fields, rows, asOf, incomplete, extra = {} }) {
    const now = Date.now()
    return {
      structuredContent: {
        asOf: asOf ?? now,
        availableAt: now,
        fields,
        rows,
        ...extra,
        source: { provider: providerOf(base), fallback: false, ...(incomplete ? { incomplete } : {}) },
      },
      content: [{ type: 'text', text: `${rows.length} rows` }],
    }
  }

  const NAME = 'News time stream'
  server.registerTool(
    'feed',
    {
      description: NAME,
      inputSchema: feedParams,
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
    async ({ limit, ...rest }) => {
      const base = baseUrl()
      const parsed = parseFeed(await fetchFeed(base, { limit: limit ?? LIMIT_MAX, ...rest }), { market: rest.market })
      const incomplete = incompleteOf(parsed)
      const result = table({
        base,
        fields: FIELDS,
        rows: parsed.rows,
        asOf: asOfOf(parsed.rows, Date.now()),
        incomplete,
        // 宿主只留 rows 与 source，游标也写进最后一行与 source.incomplete；这里单列是给直接调工具的人
        extra: { nextCursor: parsed.nextCursor },
      })
      result.content = [
        {
          type: 'text',
          text: `${parsed.rows.length} rows${parsed.nextCursor ? `, next cursor ${parsed.nextCursor}` : ''}`,
        },
      ]
      return result
    },
  )

  const DAYS_NAME = 'News per trading day'
  server.registerTool(
    'days',
    {
      description: DAYS_NAME,
      inputSchema: daysParams,
      _meta: {
        'katana/dataset': {
          id: 'news.days',
          name: DAYS_NAME,
          fields: DAYS_FIELDS,
          shape: 'table',
          refresh: { kind: 'interval', seconds: 60 },
        },
      },
    },
    async (args) => {
      const base = baseUrl()
      const payload = await fetchDays(base, args)
      return table({ base, fields: DAYS_FIELDS, rows: parseDays(payload).rows, asOf: payload.now })
    },
  )

  const THEMES_NAME = 'News of a trading day, one row per theme'
  server.registerTool(
    'themes',
    {
      description: THEMES_NAME,
      inputSchema: themesParams,
      _meta: {
        'katana/dataset': {
          id: 'news.themes',
          name: THEMES_NAME,
          fields: THEMES_FIELDS,
          shape: 'event',
          refresh: { kind: 'interval', seconds: 60 },
        },
      },
    },
    async ({ market, tradeDate, symbol, impact, direction }) => {
      const base = baseUrl()
      const items = []
      let cursor
      let pages = 0
      do {
        const page = await fetchFeed(base, { limit: LIMIT_MAX, market, tradeDate, symbol, impact, direction, cursor })
        if (!Array.isArray(page?.items))
          throw new Error('news service answered an unexpected shape: items is not an array')
        items.push(...page.items)
        cursor = page.nextCursor ?? undefined
        pages += 1
      } while (cursor !== undefined && pages < PAGES_MAX)
      const rows = themeRows(items, market)
      let incomplete
      if (cursor !== undefined) {
        // 翻满 PAGES_MAX 页还没到底：用同参数的 days 数出一共有多少条，写明还差多少
        const days = await fetchDays(base, {
          market,
          symbol,
          impact,
          direction,
          tradeDateFrom: tradeDate,
          tradeDateTo: tradeDate,
        })
        const total = parseDays(days).rows.find((row) => row.dimension === 'total')?.count ?? items.length
        incomplete = `另有约 ${Math.max(0, total - items.length)} 条没取`
      }
      return table({ base, fields: THEMES_FIELDS, rows, asOf: asOfOf(rows, Date.now()), incomplete })
    },
  )

  const META_NAME = 'News impact types'
  server.registerTool(
    'meta',
    {
      description: META_NAME,
      inputSchema: {},
      _meta: {
        'katana/dataset': {
          id: 'news.meta',
          name: META_NAME,
          fields: META_FIELDS,
          shape: 'table',
          refresh: { kind: 'once' },
        },
      },
    },
    async () => {
      const base = baseUrl()
      return table({ base, fields: META_FIELDS, rows: parseMeta(await fetchMeta(base)).rows })
    },
  )

  return server
}

serveStdio(makeServer)
