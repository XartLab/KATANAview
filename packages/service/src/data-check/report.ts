// SPDX-License-Identifier: AGPL-3.0-only

// 体检报告（决策记录 0046）：一行是「一个源 × 一个对象（品种或仓库里的一个序列）× 一项检查」，结果四选一：
// - pass 通过；
// - fail 失败：数据不符合标准、两边对不上、仓库里有坏的东西；detail 写原因，examples 附样本；
// - hint 提示：不算失败（--strict 也不算），只是告诉你：仓库里有还没补上的缺口之类，回补之前本来就是正常状态；
// - skip 未核对：没有核对成，原因写在 detail（上游连不上、源没装配、这一段仓库里没有、数据装不进标准……）。连不上不算命令出错，退出码照样是 0；
//   要让未核对也算失败（CI 里「必须真连上」），用 --strict。
// 同一份结构既渲染成终端里的表，也原样存成 JSON（给 CI 与贴进 issue 用）。

export const REPORT_VERSION = 1

export type Status = 'pass' | 'fail' | 'skip' | 'hint'

export type CheckRow = {
  /** 数据源编号（binance、okx、ashare）；仓库里的序列用它在索引帧里记的来源，没记的是 warehouse。 */
  source: string
  /** 检查的对象：品种 id，仓库的序列写成「schema 品种 id」。 */
  subject: string
  /** 检查项，如「契约 ohlcv-1d」「仓库往返 ohlcv-1d」。 */
  check: string
  status: Status
  /** 一句话：通过时写看了什么，失败与未核对时写原因。 */
  detail: string
  /** 失败的样本（最多 EXAMPLE_LIMIT 条，原文在 detail 里算过总数）。 */
  examples?: string[]
  /** 通过时顺带要说的：没核对的日子、用了哪项允许差及依据等。 */
  notes?: string[]
}

export type Report = {
  version: typeof REPORT_VERSION
  /** 数据接口标准的版本（DATA_STANDARD_VERSION）。 */
  standard: number
  /** 体检的时刻（ISO，来自注入的时钟）。 */
  generatedAt: string
  summary: { pass: number; fail: number; skip: number; hint: number }
  rows: CheckRow[]
}

/** 每行最多带几条失败样本（报告要读得下去；总数写在 detail 里）。 */
export const EXAMPLE_LIMIT = 5

export function buildReport(rows: readonly CheckRow[], standard: number, now: number): Report {
  const summary = { pass: 0, fail: 0, skip: 0, hint: 0 }
  for (const row of rows) summary[row.status]++
  return { version: REPORT_VERSION, standard, generatedAt: new Date(now).toISOString(), summary, rows: [...rows] }
}

/** 退出码：有失败是 1；strict 时有未核对也是 1；提示从不影响退出码；其余 0。 */
export function exitCodeOf(report: Report, strict = false): number {
  return report.summary.fail > 0 || (strict && report.summary.skip > 0) ? 1 : 0
}

const LABEL: Record<Status, string> = { pass: '通过', fail: '失败', skip: '未核对', hint: '提示' }

/** 显示宽度：CJK 与全角字符占 2 格，其余 1 格（终端里中文表格对齐用）。 */
function width(text: string): number {
  let total = 0
  for (const char of text) total += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠]/.test(char) ? 2 : 1
  return total
}
const pad = (text: string, size: number) => text + ' '.repeat(Math.max(0, size - width(text)))

/** 终端里的表：源、对象、检查项、结果、详情；失败与未核对的详情单独列在表后，样本逐条缩进。 */
export function renderTable(report: Report): string {
  const header = ['源', '对象', '检查项', '结果', '详情']
  const lines = report.rows.map((row) => [
    row.source,
    row.subject,
    row.check,
    LABEL[row.status],
    row.detail.length > 90 ? `${row.detail.slice(0, 89)}…` : row.detail,
  ])
  const sizes = header.map((title, column) => Math.max(width(title), ...lines.map((line) => width(line[column]))))
  const format = (cells: readonly string[]) =>
    cells
      .map((cell, column) => pad(cell, sizes[column]))
      .join('  ')
      .trimEnd()
  const out = [format(header), sizes.map((size) => '-'.repeat(size)).join('  ')]
  for (const line of lines) out.push(format(line))
  const problems = report.rows.filter((row) => row.status !== 'hint' && (row.status !== 'pass' || row.notes?.length))
  const hints = report.rows.filter((row) => row.status === 'hint')
  if (problems.length > 0) {
    out.push('', '详情')
    for (const row of problems) {
      out.push(`- ${row.source} ${row.subject} ${row.check}：${LABEL[row.status]}：${row.detail}`)
      for (const example of row.examples ?? []) out.push(`    ${example}`)
      for (const note of row.notes ?? []) out.push(`    提示：${note}`)
    }
  }
  if (hints.length > 0) {
    out.push('', '提示（不算失败，--strict 也不算）')
    for (const row of hints) {
      out.push(`- ${row.source} ${row.subject} ${row.check}：${row.detail}`)
      for (const example of row.examples ?? []) out.push(`    ${example}`)
      for (const note of row.notes ?? []) out.push(`    ${note}`)
    }
  }
  const { pass, fail, skip, hint } = report.summary
  out.push(
    '',
    `共 ${report.rows.length} 项：通过 ${pass}，失败 ${fail}，未核对 ${skip}，提示 ${hint}（数据接口标准 v${report.standard}，${report.generatedAt}）`,
  )
  return out.join('\n')
}
