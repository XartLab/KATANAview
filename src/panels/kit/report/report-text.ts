// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { BriefEntry, EntryState } from '../../../analysis/brief/book'
import { briefMarkdown } from '../../../analysis/brief/markdown'
import { dataTimeRange, partTitles, stockParts, type StockPartView } from '../../../analysis/brief/stock'
import { briefToolName } from '../../../analysis/tools'
import { formatMonthDayMinute } from '../../../time/format'
import type { DisplayZone } from '../../../time/zone-core'

// 报告的文字（#2770）：标题、状态名、缺数据的那一句、固定结尾，界面与导出的 Markdown 用同一份。
// 固定结尾（TSP H07）由界面写，不靠模型：TSP 让模型在报告末尾自己附免责声明（stock_analyzer.py 第 189 行，
// shy3130/tick-stock-panel@ef7a9c9c，MIT，2026-12-07 读），我们写死在这里，模型漏写、改写都不影响。

export const stateName = (state: EntryState): string =>
  ({ draft: t`草稿`, accepted: t`已接受`, superseded: t`已被替换`, rejected: t`已退回` })[state]

/** 列表与标题上写的名字：个股写「简称（编号）」，别的写模块名。 */
export const reportSubject = (entry: BriefEntry): string =>
  entry.module === 'stock'
    ? entry.symbolName
      ? t`${entry.symbolName}（${entry.symbol ?? ''}）`
      : (entry.symbol ?? '')
    : briefToolName(entry.module)

export const reportTitle = (entry: BriefEntry): string =>
  entry.module === 'stock'
    ? t`${reportSubject(entry)} · 个股分析 · ${entry.tradeDate}`
    : `${briefToolName(entry.module)} · ${entry.tradeDate}`

/** 数据集写成人看的名字；没有中文名的（还没接进来的数据集）写「数据集 编号」。 */
const datasetLabel = (names: (dataset: string) => string) => (dataset: string) => {
  const name = names(dataset)
  return name === dataset ? t`数据集 ${dataset}` : t`${name}（${dataset}）`
}

/** 一节没有句子时写什么：缺数据集的写缺哪几个；有数据但没显示出来的写为什么。 */
export const partNote = (view: StockPartView, names: (dataset: string) => string): string | null =>
  view.kind === 'missing'
    ? t`这节没有数据：缺 ${view.datasets.map(datasetLabel(names)).join('、')}，现在没有连接提供`
    : view.kind === 'empty'
      ? t`这节没有能显示的句子：Agent 没写，或写的句子引不上数据（见下面「没显示」）`
      : null

/** 写稿时的数据时刻：一个时刻写一个，几张表时刻不同写范围。 */
export function dataTimeText(entry: BriefEntry, zone?: DisplayZone): string | null {
  const range = dataTimeRange(entry.cites)
  if (!range) return null
  const from = formatMonthDayMinute(range.from, zone)
  const to = formatMonthDayMinute(range.to, zone)
  return from === to ? from : t`${from} 至 ${to}`
}

/** 固定结尾两行：合规提示、数据口径。 */
export const fixedFooter = (): [string, string] => [
  t`AI 生成，仅供参考，不构成投资建议；只写状态、关键价位、风险与条件情景，不是买卖指令。`,
  t`数据口径：句中的数由 KATANA 按引用从数据集取值、冻结在写稿时，不是模型写的；点句末的角标看数据集、参数、数据时刻与来源。行情快照是此刻的不复权价，公告与快讯是第三方原文。`,
]

/** 导出的 Markdown：标题、关注方向与数据时刻、各节（个股四节按固定次序，缺数据的写明）、脚注、固定结尾。 */
export function reportMarkdown(entry: BriefEntry, names: (dataset: string) => string, zone?: DisplayZone): string {
  const time = dataTimeText(entry, zone)
  const lead = [
    ...(entry.focus ? [t`关注方向：${entry.focus}`] : []),
    ...(time ? [t`数据时刻：${time}`] : []),
    t`${stateName(entry.state)} · ${entry.agent} · 收稿 ${formatMonthDayMinute(entry.receivedAt, zone)}`,
  ]
  const titles = partTitles()
  const sections =
    entry.module === 'stock'
      ? stockParts(entry.sections, entry.gaps ?? {}).map((view) =>
          view.kind === 'sentences'
            ? { ...view.section, title: titles[view.part] }
            : { title: titles[view.part], sentences: [], note: partNote(view, names) ?? undefined },
        )
      : entry.sections
  return briefMarkdown({
    title: reportTitle(entry),
    lead,
    sections,
    cites: entry.cites,
    hidden: entry.hidden.length,
    tail: fixedFooter(),
  })
}

/** 下载的文件名：stock-605990.XSHG-2026-11-12-1520.md 这样，同一天几份不撞名。 */
export function reportFileName(entry: BriefEntry): string {
  const at = new Date(entry.receivedAt + 8 * 3_600_000).toISOString().slice(11, 16).replace(':', '')
  return entry.module === 'stock'
    ? `stock-${entry.symbol ?? 'x'}-${entry.tradeDate}-${at}.md`
    : `${entry.module}-${entry.tradeDate}-${at}.md`
}
