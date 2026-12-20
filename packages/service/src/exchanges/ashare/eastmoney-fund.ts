// SPDX-License-Identifier: AGPL-3.0-only
// 东方财富基金分红送配页 fundf10.eastmoney.com/fhsp_{代码}.html：分红表（除息日、每10份派现）与拆分表（折算日、1:k），最新在前。
// ETF 不用新浪 hfq.js：它的 s 列口径前后不一，拆分日对不上不复权日线。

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
