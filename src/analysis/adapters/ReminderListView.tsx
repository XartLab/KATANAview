// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { CnAnnouncementsCoverage } from '@katanaview/market/wire/cn/premarket'
import type { Problem } from '../../i18n/problem'
import { formatDate, formatMonthDayMinute, formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { datasetZone } from '../../time/zone'
import { Segmented } from '../../ui/Segmented'
import { TextInput } from '../../ui/TextInput'
import { Toggle } from '../../ui/Toggle'
import type { Stale } from '../format'
import { reminderSections, type ReminderParams, type ReminderType } from '../reminder-model'
import type { CellPick, TableColumn, TableRow } from '../table-rows'
import type { SymbolRowActions } from '../functions'
import { DataTable, type TableSection } from './DataTable'
import '../../styles/reminders.css'

// 「今日重要提醒」件（ReminderList，#2745，复盘吧 Z98）：搜索框（代码、简称、标题）、时间次序、按类别分组、读取时刻与覆盖范围、没查完的提示，下面是表。
// 类别药丸与三个读数在定义里（FilterPills、Readout），选中的类别经 /params/kinds 传进来；表点一行联动品种（同 Table 的 link）。
// 读取时刻是本机服务那一次翻页的时刻（表的 availableAt），不是公告的发布时刻，照复盘吧写明「缓存读取时间（非发布时间）」。
// 行情类的面，不加装饰动效（AGENTS.md 界面技能表的取舍）；分段与开关自带的滑块动效来自 KatanaUI。

/**
 * 最多画几行：90，同「公告与增减持」的表（premarket-tools.ts 的 ROWS.announcements，待定，测量票 #1969，按一屏放得下估）。
 * 多出来的写「另有 N 条」，不悄悄少。
 */
export const REMINDER_ROWS = 90

export function ReminderListView({
  rows,
  reason,
  stale,
  exchangeZone,
  cn,
  coverage,
  readAt,
  params,
  onParams,
  labels,
  onRow,
  rowLabel,
  symbolOf,
  actions,
  pick,
}: {
  rows: readonly TableRow[]
  reason: string | Problem | null
  stale: Stale | null
  exchangeZone: string | null
  cn: boolean
  coverage: CnAnnouncementsCoverage | null
  readAt: number | null
  params: ReminderParams
  onParams: (next: Partial<ReminderParams>) => void
  labels: Readonly<Record<ReminderType, string>>
  onRow?: (row: TableRow) => void
  rowLabel?: (row: TableRow) => string
  symbolOf?: (row: TableRow) => string | undefined
  actions?: SymbolRowActions
  pick?: CellPick
}) {
  const { t } = useLingui()
  const display = useDisplayZone()
  const zone = datasetZone(display, exchangeZone)
  const { sections, matched, hidden } = reminderSections(rows, params, REMINDER_ROWS)
  const query = params.q.trim()
  const columns: TableColumn[] = [
    { key: 'time', label: t`时间`, format: 'datetime' },
    { key: 'name', label: t`公司`, format: 'text', maxWidth: 160 },
    {
      key: 'type',
      label: t`类别`,
      item: 'badge',
      map: labels,
      // 只给最要紧的两类上琥珀色；不用涨跌色（涨跌色有方向的意思，且跟着红涨绿跌设置变）。
      tones: { severeAbnormal: 'warn', regulatory: 'warn' },
    },
    // 窄格收列时标题留着（它就是这张表要看的）；类别分组时组头写着，先收类别列。
    { key: 'title', label: t`公告`, format: 'text', pin: true },
  ]
  const tableSections: TableSection[] = sections.map((section) => ({
    key: section.type ?? 'all',
    rows: section.rows,
    title:
      section.type === null ? undefined : (
        <h4 className="kc-an-table-group kc-rm-group">
          {labels[section.type]}
          <span className="kc-rm-group-count">{section.total}</span>
        </h4>
      ),
  }))
  const readText = readAt === null ? null : `${formatDate(readAt, zone).slice(5)} ${formatTime(readAt, false, zone)}`
  const fromText = coverage === null ? null : formatMonthDayMinute(coverage.from, zone)
  const reachedText = coverage === null ? null : formatMonthDayMinute(coverage.reached, zone)
  const empty =
    query !== ''
      ? t`没有搜到「${query}」`
      : coverage !== null && !coverage.complete
        ? t`查到的部分里没有重要提醒`
        : t`这段时间没有重要提醒`
  return (
    <div className="kc-rm">
      <div className="kc-rm-bar">
        <TextInput
          type="search"
          size="sm"
          className="kc-rm-search"
          value={params.q}
          placeholder={t`搜代码、简称、标题`}
          aria-label={t`搜索重要提醒`}
          onChange={(event) => onParams({ q: event.currentTarget.value })}
        />
        <Segmented
          size="sm"
          label={t`时间次序`}
          value={params.order}
          options={[
            ['desc', t`新的在前`],
            ['asc', t`早的在前`],
          ]}
          onValue={(value) => onParams({ order: value === 'asc' ? 'asc' : 'desc' })}
        />
        <label className="kc-rm-switch">
          <Toggle checked={params.grouped} onChange={(grouped) => onParams({ grouped })} label={t`按类别分组`} />
          <span aria-hidden="true">{t`按类别分组`}</span>
        </label>
      </div>
      {readText !== null || fromText !== null ? (
        <p className="kc-rm-meta">
          {readText !== null ? (
            <span>
              {t`读取于 ${readText}`}
              <span className="kc-rm-hint">{t`（缓存读取时间，不是公告发布时间）`}</span>
            </span>
          ) : null}
          {fromText !== null ? <span>{t`范围从 ${fromText} 起`}</span> : null}
          {query !== '' ? <span>{t`搜到 ${matched} 条`}</span> : null}
        </p>
      ) : null}
      {coverage !== null && !coverage.complete ? (
        <p className="kc-rm-warn" role="status">
          {t`未查完：只查到 ${reachedText}，更早的（到 ${fromText}）尚不能确认范围内是否有当日事项`}
        </p>
      ) : null}
      <DataTable
        columns={columns}
        sections={tableSections}
        reason={reason}
        stale={stale}
        empty={empty}
        exchangeZone={exchangeZone}
        cn={cn}
        onRow={onRow}
        rowLabel={rowLabel}
        symbolOf={symbolOf}
        actions={actions}
        pick={pick}
      />
      {hidden > 0 ? <p className="kc-rm-more">{t`另有 ${hidden} 条没列出；搜索或选类别缩小范围`}</p> : null}
    </div>
  )
}
