// SPDX-License-Identifier: AGPL-3.0-only
// 美国财政部月度公共债务表 III，2026-12-22 核对。取最新报告中未偿余额为正的可流通国债。
// https://fiscaldata.treasury.gov/datasets/monthly-statement-public-debt/mspd-table-3-marketable
import { formatSymbolRef } from '@katanaview/market/catalog'
import type { Instrument } from '@katanaview/market/instruments'
import { createProvider, decodeJson, UpstreamError } from '../http.ts'

const MSPD =
  'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/debt/mspd/mspd_table_3_market' +
  '?sort=-record_date&page%5Bsize%5D=1000&filter=outstanding_amt:gt:0' +
  '&fields=record_date,security_class1_desc,security_class2_desc,issue_date,maturity_date,outstanding_amt'

function bond(venue: 'UST' | 'CGB', code: string, maturity: string): Instrument {
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 目录中的可检索证券名称。
  const country = venue === 'UST' ? '美国国债' : '中国国债'
  return {
    ref: formatSymbolRef(code, venue),
    code,
    symbol: code,
    venue,
    category: 'bonds',
    product: 'spot',
    base: code,
    quote: venue === 'UST' ? 'USD' : 'CNY',
    precision: 4,
    tickSize: 0,
    name: `${country} ${code} ${maturity}`,
  }
}
const today = (timeZone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone }).format(new Date())

export async function usBonds(signal: AbortSignal): Promise<Instrument[]> {
  return createProvider({ name: 'FiscalData', gapMs: 0 }).request(
    MSPD,
    (bytes) => {
      const { data } = decodeJson(bytes) as { data: Record<string, string>[] }
      const date = today('America/New_York')
      // 实测一份月报 477 行（含小计），请求约两期，必须跨月，避免发布被分页截短的首期。
      const latest = data[0]?.record_date
      if (!latest || data.at(-1)?.record_date === latest) throw new UpstreamError('MSPD', 'format_changed')
      const bonds: Instrument[] = []
      for (const row of data) {
        if (row.record_date !== latest) break
        const code = row.security_class2_desc
        if (!/^[A-Z0-9]{9}$/.test(code) || !(Number(row.outstanding_amt) > 0)) continue
        if (row.issue_date <= date && row.maturity_date > date && /^\d{4}-\d{2}-\d{2}$/.test(row.maturity_date))
          bonds.push(bond('UST', code, row.maturity_date))
      }
      if (!bonds.length) throw new UpstreamError('MSPD', 'format_changed')
      return bonds
    },
    { signal },
  )
}

// 中国货币网 https://www.chinamoney.com.cn/english/bdInfo/（2026-12-22 核对）。
// 100001 = Treasury Bond。列表没有到期日，只查公开页首屏 15 条，再串行读单券详情。
const CFETS = 'https://www.chinamoney.com.cn/ags/ms/cm-u-bond-md/'
type Treasury = { bondTypeCode: string; bondDefinedCode: string; bondCode: string; issueStartDate: string }
type Detail = Treasury & { issueDate: string; lstngDate: string; dlstngDate: string; mrtyDate: string; bondCcy: string }

export async function cnBonds(signal: AbortSignal): Promise<Instrument[]> {
  const source = createProvider({ name: 'CFETS', gapMs: 0 })
  const date = today('Asia/Shanghai')
  const year = Number(date.slice(0, 4))
  for (const issueYear of [year, year - 1]) {
    const list = CFETS + `BondMarketInfoListEN?bondType=100001&issueYear=${issueYear}&pageSize=15&pageNo=1`
    const rows = await source.request(
      list,
      (bytes) => {
        const response = decodeJson(bytes) as { data: { resultList: Treasury[] } }
        if (!Array.isArray(response.data.resultList)) throw new UpstreamError('CFETS', 'format_changed')
        return response.data.resultList
      },
      { signal },
    )
    const bonds = new Map<string, Instrument>()
    for (const row of rows) {
      if (
        row.bondTypeCode !== '100001' ||
        row.issueStartDate > date ||
        !/^\d+$/.test(row.bondCode) ||
        !row.bondDefinedCode
      )
        continue
      const url = CFETS + 'BondDetailInfoEN?bondDefinedCode=' + encodeURIComponent(row.bondDefinedCode)
      const item = await source.request(
        url,
        (bytes) => (decodeJson(bytes) as { data: { bondBaseInfo: Detail } }).data.bondBaseInfo,
        { signal },
      )
      if (
        item.bondCode !== row.bondCode ||
        item.bondTypeCode !== '100001' ||
        item.bondDefinedCode !== row.bondDefinedCode
      )
        continue
      if (![item.issueDate, item.lstngDate, item.mrtyDate].every((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))) continue
      if (
        item.issueDate > date ||
        item.lstngDate > date ||
        item.mrtyDate <= date ||
        (item.dlstngDate !== '---' && item.dlstngDate <= date)
      )
        continue
      if (!['CNY', 'RMB', '---'].includes(item.bondCcy)) continue
      bonds.set(item.bondCode, bond('CGB', item.bondCode, item.mrtyDate))
    }
    if (bonds.size) return [...bonds.values()]
  }
  throw new UpstreamError('CFETS', 'format_changed')
}
