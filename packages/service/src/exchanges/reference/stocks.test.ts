// SPDX-License-Identifier: AGPL-3.0-only
import { strToU8, zipSync } from 'fflate'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { hkStocks, usStocks } from './stocks.ts'

afterEach(() => vi.unstubAllGlobals())

const nasdaq = [
  'Symbol|Security Name|Market Category|Test Issue|Financial Status|Round Lot Size|ETF|NextShares',
  'AAPL|Apple Inc. - Common Stock|Q|N|N|100|N|N',
  'TEST|Test|G|Y|N|100|N|N',
  'File Creation Time: 1222202606:00|||||||',
].join('\r\n')
const other = [
  'ACT Symbol|Security Name|Exchange|CQS Symbol|ETF|Round Lot Size|Test Issue|NASDAQ Symbol',
  'BRK.B|Berkshire Hathaway Inc.|N|BRK.B|N|1|N|BRK.B',
  'SPY|SPDR S&P 500 ETF Trust|P|SPY|Y|100|N|SPY',
  'AECO|Wedbush Analog Economy ETF|F|AECO|Y|100|N|AECO',
  'TEST|Test|A|TEST|Y|100|Y|TEST',
  'UNKNOWN|Unknown|?|UNKNOWN|N|100|N|UNKNOWN',
  'File Creation Time: 1222202606:00||||||',
].join('\n')

it('合并两份公开美股名录，认各自的测试标记、场所与 ETF 列，保留类别股点号', async () => {
  const request = vi.fn(async (url: string) => new Response(url.endsWith('/nasdaqlisted.txt') ? nasdaq : other))
  vi.stubGlobal('fetch', request)
  const rows = await usStocks(new AbortController().signal)
  expect(request).toHaveBeenCalledTimes(2)
  expect(rows.map((row) => row.ref)).toEqual(['AAPL.XNAS', 'BRK.B.XNYS', 'SPY.ARCX', 'AECO.TXSE'])
  expect(rows[0]).toMatchObject({ code: 'AAPL', name: 'Apple Inc. - Common Stock', quote: 'USD', tickSize: 0 })
  expect(rows[0]?.kind).toBeUndefined()
  expect(rows[2]?.kind).toBe('fund')
})

it('上游返回错误页时不能将它当作成功的空目录或只发布半个美股市场', async () => {
  vi.stubGlobal('fetch', async (url: string) => new Response(url.endsWith('/nasdaqlisted.txt') ? nasdaq : '<html/>'))
  await expect(usStocks(new AbortController().signal)).rejects.toMatchObject({ failure: 'format_changed' })
})

// 港交所名录只取首张表，空白单元格省略时仍须按列号取交易货币。
const sheet = (rows: string[][]) => {
  const content = rows.map((row, i) => {
    const cells = row.map((value, j) => `<x:c r="${'ABCDQ'[j]}${i + 3}" t="str"><x:v>${value}</x:v></x:c>`)
    return `<x:row r="${i + 3}">${cells.join('')}</x:row>`
  })
  return zipSync({ 'xl/worksheets/sheet1.xml': strToU8(`<x:sheetData>${content.join('')}</x:sheetData>`) })
}

it('港股保留前导零、拼音与多币种，排除衍生权证和债券', async () => {
  const file = sheet([
    ['股份代號', '股份名稱', '分類', '次分類', '交易貨幣'],
    ['00700', '騰訊控股', '股本', '股本證券(主板)', 'HKD'],
    ['80700', '騰訊控股－Ｒ', '股本', '股本證券(主板)', 'RMB'],
    ['09000', 'A&amp;B', '交易所買賣產品', '交易所買賣基金', 'USD'],
    ['10000', '權證', '衍生權證', '', 'HKD'],
    ['05000', '債券', '債券', '', 'HKD'],
  ])
  vi.stubGlobal('fetch', async () => new Response(file))
  const rows = await hkStocks(new AbortController().signal)
  expect(rows.map((row) => row.ref)).toEqual(['00700.XHKG', '80700.XHKG', '09000.XHKG'])
  expect(rows[0]?.alternateName).toBe('腾讯控股')
  expect(rows[0]?.pinyin?.full).toContain('tengxunkonggu')
  expect(rows[1]?.quote).toBe('CNY')
  expect(rows[2]).toMatchObject({ name: 'A&B', quote: 'USD', kind: 'fund', tickSize: 0 })
})

it('名录不可用要报错，用户取消不向上游发请求', async () => {
  const request = vi.fn(async () => new Response(null, { status: 503 }))
  vi.stubGlobal('fetch', request)
  await expect(usStocks(AbortSignal.abort())).rejects.toThrow()
  expect(request).not.toHaveBeenCalled()
  await expect(hkStocks(new AbortController().signal)).rejects.toThrow(/503/)
})
