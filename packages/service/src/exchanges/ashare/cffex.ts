// SPDX-License-Identifier: AGPL-3.0-only
// 期指会员持仓 cn.futuresOI（#2166，标准定义在 market wire/cn/premarket.ts）：中金所网站每个交易日收盘后的会员成交持仓排名 CSV，
// 2026-11-20 从本机实测、照事实自己写：
// - 地址 www.cffex.com.cn/sj/ccpm/{YYYYMM}/{DD}/{品种}_1.csv，品种是 IF、IH、IC、IM；GBK 编码。已出的文件回 200；没有的日子（今天还没出、周末、假日）
//   回 302 跳到一个错误页，所以认不出数据行就当「这一天没有」，不是格式变了。
// - 前两行是表头（第 2 行写了每列的意思）；之后一行一个（合约，名次）：交易日(YYYYMMDD)、合约、名次、
//   成交量排名的会员简称、成交量、比上一交易日增减、持买单量排名的会员简称、持买单量、增减、持卖单量排名的会员简称、持卖单量、增减。每个合约 20 行。
//   2026-11-19 的 IF 文件有 IF2611、IF2612、IF2703、IF2706 四个合约共 80 行。
// - 文件几点出没有文档（待核对）：这里在 15:30（收盘后半小时，自定）之后才去取当天的；还没出就回「还没出」，不拿前一天顶。
// 会员简称带括号的备注（「中信期货(代客)」）原样留着：上游区分自营和代客。

import { CN_FUTURES_OI } from '@katanaview/market/wire/cn/premarket'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { decodeGbk, UpstreamError, type Provider } from '../http.ts'
import { beijingDate } from './periods.ts'
import { PoolUnavailableError } from './pools.ts'
import { createTableCache } from './table-cache.ts'

export const CFFEX_URL = 'http://www.cffex.com.cn/sj/ccpm'
const BEIJING = 8 * 3_600_000
/** 当天的文件几点之后才去取（北京时间，分钟）：收盘 15:00 后半小时，自定，上游没写。 */
const PUBLISHED_AFTER = 15 * 60 + 30
/** 同一个文件的缓存：盘后文件不再变，10 分钟里几个格子共用一次。 */
const TTL = 600_000

export const futuresOISpec = (): DatasetSpec =>
  describeDataset(CN_FUTURES_OI, {
    refresh: { kind: 'interval', seconds: 600 },
    origin: {
      provider: 'cffex',
      official: true,
      note: 'CFFEX member position rankings (daily CSV published after the close; the publishing time is not documented)',
    },
  })

const changed = () => new UpstreamError('中金所持仓文件的格式不对，接口可能变了', 'format_changed')

const count = (text: string | undefined): number => {
  const value = Number((text ?? '').trim())
  if (!Number.isFinite(value) || (text ?? '').trim() === '') throw changed()
  return value
}

/** CSV 原文 → 行（每个合约每个名次一行）。一行数据也认不出是 null（这一天没有文件）；认出了日子不对的是格式变了。 */
export function parseCffex(text: string, date: string): DatasetRow[] | null {
  const ymd = date.replaceAll('-', '')
  const rows: DatasetRow[] = []
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split(',')
    if (!/^\d{8}$/.test(cells[0] ?? '')) continue
    if (cells.length < 12) throw changed()
    if (cells[0] !== ymd)
      throw new UpstreamError(`中金所回了 ${cells[0]} 的行，请求的是 ${ymd}，不拿别的日子冒充`, 'format_changed')
    rows.push({
      contract: cells[1].trim(),
      rank: count(cells[2]),
      volumeMember: cells[3].trim(),
      volume: count(cells[4]),
      volumeChange: count(cells[5]),
      longMember: cells[6].trim(),
      long: count(cells[7]),
      longChange: count(cells[8]),
      shortMember: cells[9].trim(),
      short: count(cells[10]),
      shortChange: count(cells[11]),
    })
  }
  return rows.length > 0 ? rows : null
}

export function createCffex(provider: Provider, options: { url?: string; now?: () => number } = {}) {
  const now = options.now ?? Date.now
  const base = options.url ?? CFFEX_URL
  const cache = createTableCache(now)

  const fetchDay = async (product: string, date: string): Promise<DatasetRow[] | null> =>
    provider.request(`${base}/${date.slice(0, 4)}${date.slice(5, 7)}/${date.slice(8, 10)}/${product}_1.csv`, (body) =>
      parseCffex(decodeGbk(body), date),
    )

  return {
    async query(product: string, requested: string | undefined): Promise<DatasetTable> {
      const at = now()
      const today = beijingDate(at)
      const local = new Date(at + BEIJING)
      const minute = local.getUTCHours() * 60 + local.getUTCMinutes()
      if (requested !== undefined && requested > today)
        throw new PoolUnavailableError('not_ready', `${requested} 还没到，没有这一天的数据`)
      if (requested !== undefined && !isTradingDay(requested, 'cn'))
        throw new PoolUnavailableError('non_trading_day', `${requested} 不是交易日`)
      // 不写日子：今天是交易日且过了 15:30 先看今天的，没出（或还没到点）就是上一个交易日。
      const latest = isTradingDay(today, 'cn') && minute >= PUBLISHED_AFTER ? today : previousTradingDay(today, 'cn')
      const date = requested ?? latest
      const load = (day: string) =>
        cache(`${CN_FUTURES_OI.id}/${product}/${day}`, TTL, async () => {
          const rows = await fetchDay(product, day)
          if (!rows) throw new PoolUnavailableError('not_ready', `中金所还没有 ${day} 的 ${product} 持仓文件`)
          const fetchedAt = now()
          return {
            dataset: CN_FUTURES_OI.id,
            asOf: Date.parse(`${day}T00:00:00Z`) - BEIJING + 15 * 3_600_000,
            availableAt: fetchedAt,
            source: { provider: 'cffex', fallback: false },
            rows,
          }
        })
      try {
        return await load(date)
      } catch (error) {
        // 没写日子、今天的还没出：退到上一个交易日（日子写在表的 asOf 里）；写了日子的不换。
        if (
          requested === undefined &&
          date === today &&
          error instanceof PoolUnavailableError &&
          error.reason?.code === 'not_ready'
        )
          return load(previousTradingDay(today, 'cn'))
        throw error
      }
    },
  }
}
