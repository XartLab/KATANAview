// SPDX-License-Identifier: AGPL-3.0-only
// 本机服务的任务进收件箱：仓库回补跑完（#1915 第四刀）。回补有结果（补了、没数据、跳过）才发，没事可做的一遍不发（backfill.ts 的 onReport 本来就这样）。
// 条目里的文字是写进去的数据，不随界面语言变（同台账备注的做法，docs/contributing/i18n.md），所以是中文字面量。

import type { BackfillReport } from '../warehouse/backfill.ts'
import type { InboxInput } from './store.ts'

export const SERVICE_SOURCE = 'service'

/** 正文里最多列多少段：起步值（待定，没有实测），长了折成「另有 N 段」。 */
const SHOWN = 20

const label = (series: { schema: string; instrument: string }) => `${series.instrument} ${series.schema}`

/* oxlint-disable katana-i18n/no-cjk-literal -- 写进收件箱的数据，不随界面语言变 */
/** 一次回补的报告成一条收件箱条目：有补成的是「完成」，只有跳过的是「失败」。 */
export function backfillInbox(report: BackfillReport, at: number): InboxInput {
  const rows = report.filled.reduce((sum, item) => sum + item.rows, 0)
  const failed = report.skipped.length > 0 && report.filled.length === 0
  const title = failed
    ? `仓库回补失败：跳过 ${report.skipped.length} 个序列`
    : `仓库回补完成：补了 ${report.filled.length} 段（${rows} 行）`
  const lines = [`# ${title}`, '']
  if (report.filled.length) {
    lines.push('## 补上的', ...report.filled.slice(0, SHOWN).map((item) => `- ${label(item.series)}：${item.rows} 行`))
    if (report.filled.length > SHOWN) lines.push(`- 另有 ${report.filled.length - SHOWN} 段`)
  }
  if (report.empty.length) lines.push('', `## 数据源回了 0 行：${report.empty.length} 段`)
  if (report.skipped.length) {
    lines.push(
      '',
      '## 跳过的',
      ...report.skipped.slice(0, SHOWN).map((item) => `- ${label(item.series)}：${item.reason}`),
    )
    if (report.skipped.length > SHOWN) lines.push(`- 另有 ${report.skipped.length - SHOWN} 个`)
  }
  return { source: SERVICE_SOURCE, title, body: lines.join('\n'), origin: { kind: 'manual' }, ts: at }
}
/* oxlint-enable katana-i18n/no-cjk-literal */
