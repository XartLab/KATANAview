// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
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
/**
 * 宽窄格的分界 720px 与两列的封顶：DataGrid 在各列按内容量出的宽之和超过容器时，从优先级低的列收起（KatanaUI#122），所以封顶要让四列之和
 * 在分界以上放得下：时间约 110px、公司封顶 140px（7 个汉字；A 股简称最多 4 个字，基金、B 股的长简称省略、悬停看全名）、类别徽标约 90px、
 * 公告封顶 360px，加内距约 720px。宽格里多出来的地方按各列宽的比例摊开，一半给公告；窄格里只留公司与公告。
 * 2026-12-06 在 380、640、900px 三种宽度下截图核对（#2745 的 PR 截图）。
 */
const WIDE_PX = 720
const NAME_PX = 140
const TITLE_PX = 360
/**
 * 窄格里公告封顶 240px：公司与公告是窄格的头两列，放不下时只缩不收；再往右的时间列要在 640px 左右的格里放得下（140 + 240 + 110 加内距约 560px），
 * 公告封得更宽就把时间挤到「+N 列」里（2026-12-06 在 640px 截图看到）。
 */
const TITLE_NARROW_PX = 240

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
  const root = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    const element = root.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry?.contentRect.width ?? 0)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const clockOf = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) ? formatMonthDayMinute(value, zone) : '—'
  const query = params.q.trim()
  // 列：宽格是 时间 · 公司 · 类别 · 公告；窄格（WIDE_PX 以下）换成 公司 · 公告 · 时间 · 类别，DataTable 收列时先留前两列（columnPriorities：
  // 第一列与「主数列」不收，时刻列算数列），所以窄格里时间写成文字列，不然留下的是时间与公司、看不到公告。分组时组头写着类别，不再每行写一遍。
  const narrow = width !== null && width < WIDE_PX
  const time: TableColumn = narrow
    ? { key: 'clock', label: t`时间`, format: 'text' }
    : { key: 'time', label: t`时间`, format: 'datetime' }
  const name: TableColumn = { key: 'name', label: t`公司`, format: 'text', maxWidth: NAME_PX }
  const title: TableColumn = {
    key: 'title',
    label: t`公告`,
    format: 'text',
    pin: true,
    maxWidth: narrow ? TITLE_NARROW_PX : TITLE_PX,
  }
  const type: TableColumn = {
    key: 'type',
    label: t`类别`,
    item: 'badge',
    map: labels,
    // 只给最要紧的两类上琥珀色；不用涨跌色（涨跌色有方向的意思，且跟着红涨绿跌设置变）。
    tones: { severeAbnormal: 'warn', regulatory: 'warn' },
  }
  const columns = (narrow ? [name, title, time, type] : [time, name, type, title]).filter(
    (column) => !(params.grouped && column === type),
  )
  const tableSections: TableSection[] = sections.map((section) => ({
    key: section.type ?? 'all',
    rows: narrow ? section.rows.map((row) => ({ ...row, clock: clockOf(row.time) })) : section.rows,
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
    <div ref={root} className="kc-rm">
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
