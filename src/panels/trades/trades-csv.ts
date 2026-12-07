// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, ZERO, type Trade } from '@katanaview/ledger'
import { formatDate, formatDateTime } from '../../time/format'

// 交易表的「导出 CSV」（#2788，TSP 对齐表 P07）：按账户导出台账里的全部成交（决策记录 0014：台账是成交的唯一来源），
// 不是表里显示的那些（不变量：导出不跟着显示变少；表最多显示 TABLE_LIMIT 笔）。纯函数，不碰 DOM：下载在对话框里做。
// 口径参考 tick-stock-panel（MIT，提交 ef7a9c9）frontend/src/custom/paper/Page.tsx 2199–2220 行：带 BOM（Excel 直接打开中文不乱码，
// BOM 由 kit/download 的 downloadText 加）、列与页面台账一致、文件名带账户与日期。比它多的：选区间、导出前写行数与区间、多账户各自导出。
// 时间一律写北京时间（A 股交易所的时区，不随界面的显示时区变，同一份文件在谁的电脑上都一样）；数值不带千分位，原样写台账里的十进制。

export const CSV_ZONE = 'Asia/Shanghai'

/** 用户可控的文字格子：以 = + - @ 开头会被表格软件当公式，前面补一个单引号（同 ledger/csv.ts 的写法）。数字格不经它。 */
export const guardFormula = (value: string): string => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value)

/** 一个格子：有逗号、引号、换行的整格加引号，引号写两遍（RFC 4180）。 */
export const csvCell = (value: string): string => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value)

/** 一张表写成 CSV 文本：行尾 CRLF（RFC 4180，Excel 与各家表格软件都认），最后一行也带行尾。不带 BOM。 */
export const csvText = (rows: readonly (readonly string[])[]): string =>
  rows.map((row) => row.map(csvCell).join(',') + '\r\n').join('')

/** 区间（北京时间的日期，含两头）；空字符串是不限。 */
export type CsvRange = { from: string; to: string }

/** 一个账户在区间里的成交（台账全量，不看表的筛选与显示上限）；trades 是台账里这个账户的成交，最旧的在前。 */
export function tradesInRange(trades: readonly Trade[], range: CsvRange): Trade[] {
  return trades.filter((trade) => {
    const day = formatDate(trade.time, CSV_ZONE)
    return (range.from === '' || day >= range.from) && (range.to === '' || day <= range.to)
  })
}

/** 导出前给人看的区间：选了就写选的，不限的那头写这批成交里最早 / 最晚那天；没有成交是 null。 */
export function shownRange(trades: readonly Trade[], range: CsvRange): CsvRange | null {
  if (trades.length === 0) return null
  return {
    from: range.from || formatDate(trades[0].time, CSV_ZONE),
    to: range.to || formatDate(trades[trades.length - 1].time, CSV_ZONE),
  }
}

export type CsvLabels = {
  /** 交易表的列名（界面语言）：账户、品种、方向、数量、价格、时间、手续费、备注。 */
  headers: {
    account: string
    instrument: string
    side: string
    qty: string
    price: string
    time: string
    fees: string
    note: string
  }
  /** 手续费币种的列名；手续费只写数，币种单列，Excel 才能直接求和。 */
  feeCurrency: string
  side: (side: Trade['side']) => string
  instrument: (ref: string) => string
}

/** 手续费：同一币种的加起来写一个数；几种币种的（加密交易所拿 BNB 抵扣之类）按币种分开、用分号隔开。没有手续费留空。 */
function feeCells(trade: Trade): [string, string] {
  const byCurrency = new Map<string, ReturnType<typeof dec>>()
  for (const fee of trade.fees)
    byCurrency.set(fee.currency, (byCurrency.get(fee.currency) ?? ZERO).plus(dec(fee.amount)))
  const entries = [...byCurrency]
  return [entries.map(([, amount]) => canon(amount)).join(';'), entries.map(([currency]) => currency).join(';')]
}

/** 成交台账的 CSV（列与交易表一致：账户、品种、方向、数量、价格、时间（北京时间）、手续费、手续费币种、备注）。 */
export function tradesCsv(trades: readonly Trade[], accountName: string, labels: CsvLabels): string {
  const { headers } = labels
  const rows = [
    [
      headers.account,
      headers.instrument,
      headers.side,
      headers.qty,
      headers.price,
      headers.time,
      headers.fees,
      labels.feeCurrency,
      headers.note,
    ],
    ...trades.map((trade) => {
      const [fees, feeCurrency] = feeCells(trade)
      return [
        guardFormula(accountName),
        guardFormula(labels.instrument(trade.instrument)),
        labels.side(trade.side),
        trade.qty,
        trade.price,
        formatDateTime(trade.time, CSV_ZONE),
        fees,
        // 币种是导入文件里的自由文本（parseFees 只限长度），同样防公式
        guardFormula(feeCurrency),
        guardFormula(trade.note),
      ]
    }),
  ]
  return csvText(rows)
}

/** 文件名里只留字母、数字（含中文）、空格与 . _ -，别的（/ \ : * ? " < > | 与控制字符）换成 _（连着的并成一个、头尾的去掉），免得各家系统存不下。 */
export const safeFileName = (name: string): string =>
  name
    .replace(/[^\p{L}\p{N} ._-]/gu, '_')
    .replace(/_+/g, '_')
    .replace(/_?\s+_?/g, ' ')
    .replace(/^[\s_]+|[\s_]+$/g, '')

/** 文件名：账户名 + 成交台账 + 区间（shownRange：不限的那头是这批成交里最早 / 最晚那天）。 */
export const csvFileName = (accountName: string, title: string, range: CsvRange): string =>
  `${safeFileName(`${accountName} ${title} ${range.from}_${range.to}`)}.csv`
