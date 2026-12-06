// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import type { BriefEntry } from '../../../analysis/brief/book'
import { EMPTY_FILTER, filterLibrary, LIBRARY_MODULES, type LibraryFilter } from '../../../analysis/brief/library'
import type { OpenTable } from '../../../analysis/functions'
import { briefToolName } from '../../../analysis/tools'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { TextInput } from '../../../ui/TextInput'
import { usePanelHost } from '../host'
import { PanelState } from '../PanelState'
import type { ShellDialog } from '../types'
import { askStockReport } from './ask-stock'
import { RemovedNote } from './RemovedNote'
import { ReportList } from './ReportList'

// 跨品种的报告库（#2770，TSP K15、R03）：稿件库里个股分析、复盘总结、早报三类稿，按交易日、品种、类型筛，按句子、关注方向、品种名搜。
// 放在收件箱面板里（顶上切「收件箱 / 报告库」）：收件箱本来就是 Agent 交来的东西的去处；不新开面板种类。
// TSP 的个股报告与复盘报告各在自己的页面里看历史（StockAnalysisBubble.tsx、custom/review），我们合在一处、能跨类搜。

const ALL = ''

export function ReportLibrary({
  openDialog,
  openTable,
}: {
  openDialog: (dialog: ShellDialog) => void
  openTable?: OpenTable
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const entries = useSelector(host.briefs.store, (state) => state.entries)
  const loaded = useSelector(host.briefs.store, (state) => state.ready)
  const [filter, setFilter] = useState<LibraryFilter>(EMPTY_FILTER)
  const [open, setOpen] = useState<string | null>(null)
  if (!loaded) return null
  const shown = filterLibrary(entries, filter)
  const all = filterLibrary(entries, EMPTY_FILTER)
  const patch = (next: Partial<LibraryFilter>) => setFilter((current) => ({ ...current, ...next }))
  const types: (readonly [string, string])[] = [
    [ALL, t`全部`],
    ...LIBRARY_MODULES.map((module) => [module, briefToolName(module)] as const),
  ]
  const rewrite = (entry: BriefEntry, focus: string | null) => {
    if (!entry.symbol) return
    askStockReport(host, openDialog, { symbol: entry.symbol, name: entry.symbolName ?? entry.symbol, focus })
  }
  const filtered = JSON.stringify(filter) !== JSON.stringify(EMPTY_FILTER)

  return (
    <div className="kc-rp-library">
      <div className="kc-rp-filters" role="search" aria-label={t`筛选报告`}>
        <Segmented
          size="sm"
          label={t`按类型筛选`}
          value={filter.modules[0] ?? ALL}
          options={types}
          onValue={(value) => patch({ modules: value === ALL ? [] : [value as (typeof LIBRARY_MODULES)[number]] })}
        />
        <span className="kc-rp-label">{t`交易日`}</span>
        <TextInput
          size="sm"
          type="date"
          aria-label={t`从哪天`}
          value={filter.from ?? ''}
          onChange={(event) => patch({ from: event.target.value || null })}
        />
        <span className="kc-rp-label">{t({ message: '至', context: '日期范围' })}</span>
        <TextInput
          size="sm"
          type="date"
          aria-label={t`到哪天`}
          value={filter.to ?? ''}
          onChange={(event) => patch({ to: event.target.value || null })}
        />
        <TextInput
          size="sm"
          aria-label={t`品种`}
          placeholder={t`品种：编号或简称`}
          value={filter.symbol}
          onChange={(event) => patch({ symbol: event.target.value })}
        />
        <TextInput
          size="sm"
          type="search"
          aria-label={t`搜报告`}
          placeholder={t`搜句子、关注方向`}
          value={filter.query}
          onChange={(event) => patch({ query: event.target.value })}
        />
        {/* 筛不出来时空态里有「清除筛选」，这里不再放第二个。 */}
        {filtered && shown.length > 0 && (
          <Button size="sm" onClick={() => setFilter(EMPTY_FILTER)}>
            {t`清除筛选`}
          </Button>
        )}
        <span className="kc-rp-count" role="status">
          {filtered ? t`${shown.length} / ${all.length} 份` : t`共 ${all.length} 份`}
        </span>
      </div>
      <RemovedNote scope={() => true} />
      {all.length === 0 ? (
        <PanelState title={t`报告库还是空的`}>
          <p>{t`在品种详情的「分析」里让 Agent 写个股分析稿，或把复盘总结、早报放进看板，稿都会归档在这里。`}</p>
        </PanelState>
      ) : shown.length === 0 ? (
        <PanelState
          title={t`没有符合条件的稿`}
          actions={<Button onClick={() => setFilter(EMPTY_FILTER)}>{t`清除筛选`}</Button>}
        />
      ) : (
        <ReportList
          entries={shown}
          open={open}
          onOpen={setOpen}
          label={t`报告库`}
          subject
          openTable={openTable}
          onRewrite={rewrite}
        />
      )}
    </div>
  )
}
