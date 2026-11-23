// SPDX-License-Identifier: AGPL-3.0-only
import { boardOf } from '@katanaview/market/rules'

// 自选导入的解析（#2168，TSP W02）：粘贴的代码文本，或券商软件导出的文本 / CSV。只在浏览器本地解析，不上传。
// 认的写法（出处：这几家软件常见的导出样式，没有拿到各家官方的格式说明，细节待核对）：
// - 纯 6 位代码，空白、逗号、分号、换行都算分隔：`600519 000001`
// - 带交易所的：`SH600519`、`600519.SH`、`600519.XSHG`（SH / SZ / BJ，大小写不分）
// - 通达信自定义板块的 .blk：每行 7 位，第 1 位是市场（0 深、1 沪；2 北交所待核对）后 6 位代码：`1600519`。
//   只在整段每一行都是一个 7 位码时这样认：夹在别的内容里的 7 位数多半是成交量之类的数，当长度不对列进「无效」。
// - 带表头的表（同花顺、东方财富导出的 csv / txt）：表头有「代码」（或 code / symbol）一列时只读这一列，名称列照抄给预览看；
//   东方财富 csv 里 Excel 防丢零的 `="000001"` 写法去掉等号与引号。
// 只有 6 位代码时按代码段认交易所：沪 600/601/603/605/688/689 与基金 51/56/58，深 000–004、300、基金 159，北交所 92（packages/market 的 boardOf 同一份规则）。
// 000001 这种沪深都有的（上证指数 / 平安银行）取股票。不认识的、不是 6 位 / 7 位的数字串，都进「无效」列出来，不静默丢。
// 同花顺自己的 .sel（二进制）不认：要在同花顺里导出成文本。

export type ImportRow = {
  /** 原文里这一项。 */
  raw: string
  /** 品种 id（代码.场所）；认不出是 null。 */
  ref: string | null
  /** 文件里给的名字（有名称列时）。 */
  name?: string
  /** 认不出时说为什么。 */
  why?: string
}

const VENUE_WORD: Record<string, string> = {
  SH: 'XSHG',
  SZ: 'XSHE',
  BJ: 'BJSE',
  XSHG: 'XSHG',
  XSHE: 'XSHE',
  BJSE: 'BJSE',
}

/** 6 位代码按代码段认交易所；认不出是 null。 */
export function venueOfCode(code: string): string | null {
  if (!/^\d{6}$/.test(code)) return null
  for (const venue of ['XSHG', 'XSHE', 'BJSE']) if (boardOf(venue, code)) return venue
  if (/^(51|56|58)/.test(code)) return 'XSHG'
  if (code.startsWith('159')) return 'XSHE'
  return null
}

const MARKET_DIGIT: Record<string, string> = { '0': 'XSHE', '1': 'XSHG', '2': 'BJSE' }
const BLK_CODE = /^[012]\d{6}$/

/** 一项（已去掉引号、等号）认成品种 id；blk 是整段都是通达信 .blk 的 7 位码。 */
function refOf(token: string, blk = false): { ref: string } | { why: string } | null {
  const upper = token.toUpperCase()
  let match = /^(SH|SZ|BJ)\.?(\d{6})$/.exec(upper)
  if (match) return { ref: `${match[2]}.${VENUE_WORD[match[1]]}` }
  match = /^(\d{6})\.?(SH|SZ|BJ|XSHG|XSHE|BJSE)$/.exec(upper)
  if (match) return { ref: `${match[1]}.${VENUE_WORD[match[2]]}` }
  if (blk && BLK_CODE.test(token)) return { ref: `${token.slice(1)}.${MARKET_DIGIT[token[0]]}` }
  if (/^\d{6}$/.test(token)) {
    const venue = venueOfCode(token)
    return venue ? { ref: `${token}.${venue}` } : { why: 'unknown-range' }
  }
  // 数字串但长度不对（5 位、8 位……）：像代码、写错了；带小数点的是价格之类的数，不当代码。
  if (/^\d{4,9}$/.test(token)) return { why: 'bad-length' }
  return null
}

const clean = (cell: string) => cell.trim().replace(/^=?"?/, '').replace(/"$/, '').trim()

/** 表头那一行里「代码」「名称」在第几列；没有表头是 null。 */
function header(line: string): { split: RegExp; code: number; name: number } | null {
  const split = line.includes('\t') ? /\t/ : /[,;，]/
  const cells = line.split(split).map((cell) => clean(cell).toLowerCase())
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 要匹配的是导出文件里表头的原文，不是界面文案
  const code = cells.findIndex((cell) => ['代码', '证券代码', '股票代码', 'code', 'symbol'].includes(cell))
  if (code < 0) return null
  return {
    split,
    code,
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上：表头原文
    name: cells.findIndex((cell) => ['名称', '证券名称', '股票名称', '简称', 'name'].includes(cell)),
  }
}

/** 解析：去重（同一个品种、同一个认不出的原文都只留第一次），保持原文顺序。分不出的原样放进 why 里，界面按 why 翻译。 */
export function parseImport(text: string): ImportRow[] {
  const rows: ImportRow[] = []
  const seen = new Set<string>()
  const push = (raw: string, name: string | undefined, found: ReturnType<typeof refOf>) => {
    if (found === null) return
    const named = name ? { name } : {}
    const key = 'ref' in found ? found.ref : `bad:${raw}`
    if (seen.has(key)) return
    seen.add(key)
    rows.push('ref' in found ? { raw, ref: found.ref, ...named } : { raw, ref: null, why: found.why, ...named })
  }
  const lines = text
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
  const table = lines.length ? header(lines[0]) : null
  const blk = !table && lines.every((line) => BLK_CODE.test(line.trim()))
  for (const line of table ? lines.slice(1) : lines) {
    if (table) {
      const cells = line.split(table.split)
      const raw = clean(cells[table.code] ?? '')
      push(raw, table.name >= 0 ? clean(cells[table.name] ?? '') : undefined, refOf(raw))
      continue
    }
    for (const piece of line.split(/[\s,;，、]+/)) {
      const token = clean(piece)
      if (token !== '') push(token, undefined, refOf(token, blk))
    }
  }
  return rows
}
