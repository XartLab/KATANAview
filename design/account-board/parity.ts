// SPDX-License-Identifier: AGPL-3.0-only
import atas from '../../docs/parity/atas-x.md?raw'
import tradingview from '../../docs/parity/tradingview.md?raw'
import openmarket from '../../docs/parity/openmarket.md?raw'

// 同仓 scripts/parity/verify.py 的七列与状态约定。统计表头可能滞后，只按实际条目计数。
export const states = ['有', '部分', '没有', '等后端', '不做']
export const labels = ['已有', '部分', '缺失', '等后端', '不做']
function parse(text: string) {
  let section = ''
  let heading = ''
  const totals = states.map(() => 0)
  const sections = new Map<string, number[]>()
  const rows = []
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (line.startsWith('## ')) section = line.slice(3).trim()
    if (/^#{2,3} /.test(line)) heading = line.replace(/^#{2,3} /, '').trim()
    if (!line.startsWith('| ') || section === '统计') continue
    const cols = line
      .trim()
      .split(/(?<!\\)\|/)
      .slice(1, -1)
      .map((value) => value.trim().replaceAll('\\|', '|'))
    const state = states.indexOf(cols[3])
    if (cols.length !== 7 || state === -1) continue
    const counts = sections.get(section) ?? states.map(() => 0)
    counts[state]++
    sections.set(section, counts)
    totals[state]++
    const [, original, description, , current, issue, source] = cols
    rows.push({ line: index + 1, heading, section, original, description, state, current, issue, source })
  }
  return {
    rows,
    totals,
    sections: [...sections].map(
      ([section, counts]) => [section, counts.reduce((a, b) => a + b, 0), ...counts] as const,
    ),
  }
}
export const tables = { atas: parse(atas), tradingview: parse(tradingview), openmarket: parse(openmarket) }
