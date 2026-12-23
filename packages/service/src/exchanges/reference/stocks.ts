// SPDX-License-Identifier: AGPL-3.0-only
// 只读上市名录，无账户、行情或委托能力。来源与字段核对日期 2026-12-22。
// Nasdaq Trader https://www.nasdaqtrader.com/trader.aspx?id=symboldirdefs
// 新增 F 场所 https://www.nasdaqtrader.com/TraderNews.aspx?id=DTN2026-10 与 https://www.txse.com/regulations/id-codes
// 香港交易所 https://www.hkex.com.hk/Services/Trading/Securities/Securities-Lists?sc_lang=zh-HK
import { Converter } from 'opencc-js/t2cn'
import { formatSymbolRef } from '@katanaview/market/catalog'
import type { Instrument } from '@katanaview/market/instruments'
import { strFromU8, unzipSync } from 'fflate'
import { withPinyin } from '../../pinyin.ts'
import { createProvider, UpstreamError } from '../http.ts'

const NASDAQ = 'https://www.nasdaqtrader.com/dynamic/SymDir/'
const HKEX = 'https://www.hkex.com.hk/chi/services/trading/securities/securitieslists/ListOfSecurities_c.xlsx'
const exchanges = new Map([
  ['N', 'XNYS'],
  ['A', 'XASE'],
  ['P', 'ARCX'],
  ['Z', 'BATS'],
  ['F', 'TXSE'],
])

function stock(code: string, name: string, venue: string, quote: string, fund: boolean): Instrument {
  return {
    ref: formatSymbolRef(code, venue),
    code,
    symbol: code,
    venue,
    category: 'stocks',
    product: 'spot',
    base: code,
    quote,
    // 仅显示精度沿用 Alpaca（决策 0051）。名录没有固定最小价位，0 表示未知，不编造下单规则。
    precision: 4,
    tickSize: 0,
    name,
    ...(fund ? { kind: 'fund' as const } : {}),
  }
}

function listed(bytes: Uint8Array, other: boolean): Instrument[] {
  const lines = strFromU8(bytes).trim().split(/\r?\n/)
  const fields = lines.shift()?.split('|') ?? []
  const test = fields.indexOf('Test Issue')
  const etf = fields.indexOf('ETF')
  if (
    fields[0] !== (other ? 'ACT Symbol' : 'Symbol') ||
    fields[1] !== 'Security Name' ||
    (other && fields[2] !== 'Exchange') ||
    test < 0 ||
    etf < 0 ||
    !lines.pop()?.startsWith('File Creation Time:')
  )
    throw new UpstreamError('Symbol Directory', 'format_changed')
  const instruments: Instrument[] = []
  for (const line of lines) {
    const columns = line.split('|')
    const [code, name, exchange] = columns
    if (columns[test] !== 'N') continue
    const venue = other ? exchanges.get(exchange) : 'XNAS'
    if (venue && code && name) instruments.push(stock(code, name.trim(), venue, 'USD', columns[etf] === 'Y'))
  }
  if (!instruments.length) throw new UpstreamError('Symbol Directory', 'format_changed')
  return instruments
}

export async function usStocks(signal: AbortSignal): Promise<Instrument[]> {
  // 两份文件各读一次，串行共用同一取消信号和外层目录的总时限。
  const source = createProvider({ name: 'Nasdaq Trader', gapMs: 0 })
  const nasdaq = await source.request(NASDAQ + 'nasdaqlisted.txt', (body) => listed(body, false), { signal })
  const other = await source.request(NASDAQ + 'otherlisted.txt', (body) => listed(body, true), { signal })
  return nasdaq.concat(other)
}

// 港交所中文 XLSX 首张表把正文直接放在 x:v 中。只解这张表，按单元格列号读，跳过空列不串位。
// 实测该表解压后 17,043,367 字节，给证券数量翻倍留空间，不接受异常大小的归档成员。
const SHEET = 'xl/worksheets/sheet1.xml'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 港交所表格的分类字段，按原文匹配。
const HK = { equity: '股本', reit: '房地產投資信託基金', etf: '交易所買賣基金' }
const simplified = Converter({ from: 'hk', to: 'cn' })
function hkDirectory(bytes: Uint8Array): Instrument[] {
  const sheets = unzipSync(bytes, { filter: (entry) => entry.name === SHEET && entry.originalSize <= 2 * 17_043_367 })
  const file = sheets[SHEET]
  if (!file) throw new UpstreamError('HKEX XLSX', 'format_changed')
  const instruments: Instrument[] = []
  for (const [row] of strFromU8(file).matchAll(/<x:row\b[^>]*>.*?<\/x:row>/gs)) {
    const values = new Map<string, string>()
    for (const [, column, text] of row.matchAll(/<x:c\b[^>]*\br="([ABCDQ])\d+"[^>]*><x:v>([^<]*)<\/x:v>/g)) {
      values.set(column, text.trim())
    }
    const category = values.get('C')
    const etf = values.get('D') === HK.etf
    if (category !== HK.equity && category !== HK.reit && !etf) continue
    const code = values.get('A')
    const name = values.get('B')?.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
    const currency = values.get('Q')
    if (!code || !/^\d{5}$/.test(code) || !name || !currency || !/^[A-Z]{3}$/.test(currency))
      throw new UpstreamError('HKEX XLSX', 'format_changed')
    const listed = withPinyin(stock(code, name, 'XHKG', currency === 'RMB' ? 'CNY' : currency, etf))
    const alternateName = simplified(name)
    instruments.push(alternateName === name ? listed : { ...listed, alternateName })
  }
  if (!instruments.length) throw new UpstreamError('HKEX XLSX', 'format_changed')
  return instruments
}

export async function hkStocks(signal: AbortSignal): Promise<Instrument[]> {
  return createProvider({ name: 'HKEX', gapMs: 0 }).request(HKEX, hkDirectory, { signal })
}
