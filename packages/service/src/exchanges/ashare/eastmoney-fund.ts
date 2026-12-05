// SPDX-License-Identifier: AGPL-3.0-only
// 东方财富基金的分红送配（#2693，ETF 的复权因子用）：fundf10.eastmoney.com/fhsp_{代码}.html，2026-12-05 读 510500、510300、159919、
// 512880、513100（照事实自己写）。页里两张表：
// - class「w782 comm cfxq」分红：年份、权益登记日、除息日、「每10份派现金1.4900元」、分红发放日；
// - class「w782 comm fhxq」拆分：年份、拆分折算日、拆分类型（份额分拆 / 份额折算）、「1:1.1454」；
// 没有记录时整表一行 colspan 的「暂无分红信息!」「暂无拆分信息!」。最新在前。UTF-8。
// 为什么不用新浪 hfq.js：ETF 那份的 s 列口径前后不一（510500 是累计连乘，510180、159901 是最近一次的比例），
// 510500 2022-08-26 的拆分在 08-26 与 08-29 各记一项，跟腾讯不复权日线对不上（实测同日），见 factors.ts。

import type { FundEvent } from '@katanaview/market/adjust'
import { UpstreamError, type Provider } from '../http.ts'

export const EASTMONEY_FUND_URL = 'https://fundf10.eastmoney.com'

// 原因写在 new …Error 里（决策记录 0034 只放行这里的中文）。
const changed = () => new UpstreamError('东方财富基金分红送配页的格式不对，网页可能改版了', 'format_changed')

const cellsOf = (row: string) =>
  [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(([, cell]) => cell.replace(/<[^>]+>/g, '').trim())

/** 一张表的数据行（每行的格子）；「暂无」那一行不算。找不到这张表是格式变了。 */
function tableRows(html: string, kind: 'cfxq' | 'fhxq'): string[][] {
  const table = new RegExp(`<table class=['"]w782 comm ${kind}['"]>([\\s\\S]*?)</table>`).exec(html)
  if (!table) throw changed()
  const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(table[1])?.[1] ?? ''
  return (
    [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)]
      .map(([, row]) => cellsOf(row))
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 认上游网页「暂无分红信息!」那一行，不是界面文案
      .filter((cells) => !(cells.length === 1 && cells[0].startsWith('暂无')))
  )
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

/** 分红送配页 → 权益事件，按日期从早到晚。认不出的行报格式变了，不静默丢（丢一次分红前复权就错一截）。 */
export function parseFundEvents(html: string): FundEvent[] {
  const events: FundEvent[] = []
  for (const cells of tableRows(html, 'cfxq')) {
    const cash = /每10份派现金([\d.]+)元/.exec(cells[3] ?? '')
    if (!DATE.test(cells[2] ?? '') || !cash) throw changed()
    events.push({ exDate: cells[2], cash: Number(cash[1]) / 10 })
  }
  for (const cells of tableRows(html, 'fhxq')) {
    const ratio = /^1:([\d.]+)$/.exec(cells[3] ?? '')
    if (!DATE.test(cells[1] ?? '') || !ratio || !(Number(ratio[1]) > 0)) throw changed()
    events.push({ exDate: cells[1], split: Number(ratio[1]) })
  }
  return events.sort((a, b) => a.exDate.localeCompare(b.exDate))
}

export function createEastmoneyFund(provider: Provider, url: string) {
  return {
    /** 一只基金的分红与拆分折算记录。 */
    events: (code: string, signal?: AbortSignal): Promise<FundEvent[]> =>
      provider.request(`${url}/fhsp_${code}.html`, (body) => parseFundEvents(new TextDecoder().decode(body)), {
        signal,
      }),
  }
}

export type EastmoneyFund = ReturnType<typeof createEastmoneyFund>
