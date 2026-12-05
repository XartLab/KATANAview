// SPDX-License-Identifier: AGPL-3.0-only
// 竞价 vs 收盘（#2704，TSP R08「复盘里注入竞价对照」）：当天的竞价榜（cn.auction）逐只对上那天收盘的涨跌幅（cn.snapshot 按日）
// 与收盘涨停池（cn.limitUp 按日），算差值与开盘买到收盘的收益，再汇总竞价高开股。纯函数。
// 口径照 TSP 的盘前风向标对照（shy3130/tick-stock-panel，MIT，backend/app/services/auction_benchmark.py 的 _enrich：
// 当日开盘到收盘、全天两个收益，commit 51f0929，2026-12-06 读），按我们的数据重写：
// - 竞价涨幅、收盘涨幅都对同一个昨收，单位是百分数（3.5 表示 3.5%）。
// - 差值 = 收盘涨幅 − 竞价涨幅（百分点）：正的是开盘后走强。
// - 开盘到收盘 = (1 + 收盘涨幅) ÷ (1 + 竞价涨幅) − 1：09:25 竞价撮合的价就是开盘价，两个涨幅的基准是同一个昨收，所以这样算等于收盘价 ÷ 开盘价 − 1。
// - 涨停：收盘在涨停池里（那天收盘封住的）；池子取不到是 null，不写「否」。
// - 列哪些：按竞价金额从大到小取前 limit 只（同「竞价」工具的竞价榜排法），竞价涨幅缺的不列；高开 = 竞价涨幅 > 0。
//   收盘涨幅缺的票（停牌、快照里没有）照样列，差值与收益是 null，汇总不算它（另报几只缺）。

export type AuctionCloseInput = {
  /** 竞价榜的行：品种、名字、竞价涨幅（%）、竞价金额（元）。 */
  auction: readonly {
    symbol: string
    name: string
    changePercent: number | null
    amount: number | null
  }[]
  /** 那天收盘的涨跌幅（%），按品种；快照里没有的票不在表里。 */
  close: ReadonlyMap<string, number | null>
  /** 那天收盘封住涨停的品种；取不到是 null。 */
  limitUp: ReadonlySet<string> | null
  /** 最多列几只。 */
  limit: number
}

export type AuctionCloseRow = {
  symbol: string
  name: string
  auction: number
  amount: number | null
  close: number | null
  /** 收盘 − 竞价（百分点，两位小数）。 */
  gap: number | null
  /** 开盘买到收盘（%，两位小数）。 */
  fromOpen: number | null
  limitUp: boolean | null
}

export type AuctionCloseSummary = {
  /** 列了几只、其中高开几只、高开里收盘涨幅缺的几只。 */
  count: number
  highOpen: number
  missing: number
  /** 高开股（有收盘数的）平均收盘涨幅、平均开盘到收盘（%，两位小数）；一只都没有是 null。 */
  avgClose: number | null
  avgFromOpen: number | null
  /** 高开股里收盘比竞价强（差值 > 0）的只数，收盘封住涨停的只数（涨停池取不到是 null）。 */
  stronger: number
  limitUps: number | null
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits

export function auctionCloseRows(input: AuctionCloseInput): AuctionCloseRow[] {
  return input.auction
    .filter((row): row is typeof row & { changePercent: number } => row.changePercent !== null)
    .sort((a, b) => (b.amount ?? -Infinity) - (a.amount ?? -Infinity) || a.symbol.localeCompare(b.symbol))
    .slice(0, Math.max(0, input.limit))
    .map((row) => {
      const close = input.close.get(row.symbol) ?? null
      return {
        symbol: row.symbol,
        name: row.name,
        auction: row.changePercent,
        amount: row.amount,
        close,
        gap: close === null ? null : round(close - row.changePercent, 2),
        fromOpen:
          close === null || row.changePercent <= -100
            ? null
            : round(((1 + close / 100) / (1 + row.changePercent / 100) - 1) * 100, 2),
        limitUp: input.limitUp ? input.limitUp.has(row.symbol) : null,
      }
    })
}

export function auctionCloseSummary(rows: readonly AuctionCloseRow[]): AuctionCloseSummary {
  const high = rows.filter((row) => row.auction > 0)
  const known = high.filter((row) => row.close !== null && row.fromOpen !== null)
  const mean = (values: number[]) =>
    values.length === 0 ? null : round(values.reduce((sum, value) => sum + value, 0) / values.length, 2)
  return {
    count: rows.length,
    highOpen: high.length,
    missing: high.length - known.length,
    avgClose: mean(known.map((row) => row.close!)),
    avgFromOpen: mean(known.map((row) => row.fromOpen!)),
    stronger: known.filter((row) => row.gap! > 0).length,
    limitUps: rows.some((row) => row.limitUp === null) ? null : high.filter((row) => row.limitUp).length,
  }
}
