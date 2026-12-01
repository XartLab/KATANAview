// SPDX-License-Identifier: AGPL-3.0-only
// 小 CSV 解析器（#2258 第 5 步）：RFC 4180 的子集——引号里的分隔符、换行与双引号（""）；第一行是列名；去开头的 BOM；CRLF 与 LF 都认。
// 报错的行号是文件里的行（空行、引号里的换行都数），不是第几条记录。
// 不猜：列数和表头对不上的行整个文件报错，不补空不丢行（决策记录 0005）。值都是字符串，转成数与时间由 records.ts 的映射按声明的写法做。

import { DataSourceError } from '@katanaview/market/wire/standard/source'

export function parseCsv(text: string, delimiter = ','): Array<Record<string, string>> {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let touched = false
  // 文件里的行号（从 1 起，数物理换行，引号里的换行也算）：一行记录从哪一行开始，报错时指给用户看。
  let line = 1
  let rowLine = 1
  const rowLines: number[] = []
  for (let at = 0; at < body.length; at += 1) {
    const char = body[at]!
    if (quoted) {
      if (char !== '"') {
        cell += char
        if (char === '\n' || (char === '\r' && body[at + 1] !== '\n')) line += 1
      } else if (body[at + 1] === '"') {
        cell += '"'
        at += 1
      } else quoted = false
      continue
    }
    if (char === '"' && cell === '') {
      quoted = true
      touched = true
    } else if (char === delimiter) {
      row.push(cell)
      cell = ''
      touched = true
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && body[at + 1] === '\n') at += 1
      if (touched || cell !== '') row.push(cell)
      if (row.length > 0) {
        rows.push(row)
        rowLines.push(rowLine)
      }
      row = []
      cell = ''
      touched = false
      line += 1
      rowLine = line
    } else {
      cell += char
      touched = true
    }
  }
  if (quoted) throw new DataSourceError('unavailable', 'CSV 里有引号没有闭合')
  if (touched || cell !== '') row.push(cell)
  if (row.length > 0) {
    rows.push(row)
    rowLines.push(rowLine)
  }
  const [header, ...data] = rows
  if (!header) return []
  return data.map((cells, index) => {
    if (cells.length !== header.length)
      throw new DataSourceError(
        'unavailable',
        `CSV 第 ${rowLines[index + 1]} 行有 ${cells.length} 列，表头有 ${header.length} 列`,
      )
    return Object.fromEntries(header.map((name, column) => [name.trim(), cells[column]!]))
  })
}
