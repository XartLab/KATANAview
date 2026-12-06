// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { ALL, bullFilter, bullOptions, bullRows, NO_THEME, type BullParams, type BullRow } from '../bull-history-model'
import type { SymbolRowActions } from '../functions'
import type { TableColumn, TableData, TableRow } from '../table-rows'
import { DataTable } from './DataTable'
import '../../styles/bull-history.css'

// 历史牛股的一格（#2729，复盘吧 Z63）：上面一排是 N（10 / 20 / 60 日）、见顶的年份与月份、题材，下面是段表（品种、起点、见顶、涨幅、涨停次数、最高连板、题材）。
// 表达照 TradingView Screener 的表：涨幅画成条（满格是这一份里最大的涨幅），复盘吧的「历史牛股」只有一张按年归档的名单，没有涨幅条与图上联动（2026-12-06 对照 docs/parity/fupanba.md 的 Z63 行）。
// 点一行：联动组的图换到这只票、摆到这一段并框出起点到见顶（showRange），一句回执写框的是哪一段；没联动写怎么办。表格是目录同一份 DataTable（列、行菜单、窄格收列）。
// 高频刷新的面不加装饰动效（AGENTS.md 界面技能取舍）：这里没有动效。

/** 名称列最宽多少像素：同 RPS 强度（RpsBoardView 的 NAME_MAX_PX，约 10 个汉字宽）。 */
const NAME_MAX_PX = 160
/** 题材列最宽多少像素：约 8 个汉字（数据字号一个汉字约 13px）加内距。依据：推导，题材名多是 2–6 个字（同花顺涨停原因），长的省略、悬停看全。 */
const THEME_MAX_PX = 120
/** 年份、月份、题材下拉的宽：「全部题材」与「算力 · 12」这样的项放得下。依据：推导（6 个汉字加段数约 110px，加箭头）。 */
const SELECT_PX = 128

/**
 * 涨幅条的满格：这一份涨幅的第 90 百分位（超过的画满，数字照写）。一段四位数的妖股涨幅会把别的条都压成一个点（2026-12-06 截图看到），
 * 取分位数让前面大半的段之间看得出差别。依据：待定，起始值 0.9（前 10% 画满、余下按比例，按模拟数据截图挑的），真实全市场数据下取第几分位由测量票 #2736 定。
 */
const BAR_QUANTILE = 0.9
function barScale(gains: readonly number[]): number {
  const sorted = gains.filter((value) => value > 0).sort((a, b) => b - a)
  return sorted[Math.floor(sorted.length * (1 - BAR_QUANTILE))] ?? sorted[0] ?? 1
}

export function BullHistoryView({
  data,
  params,
  onParam,
  onShow,
  actions,
}: {
  data: TableData
  params: BullParams
  /** 改一项参数（写回数据模型）；没给就不画切换（只读）。 */
  onParam?: (key: keyof BullParams, value: string) => void
  /** 点一行：图摆到那一段（回 null 是没有这个动作，只联动品种）。 */
  onShow: (row: BullRow) => { ok: boolean; message?: string } | null
  actions?: SymbolRowActions
}) {
  const { t } = useLingui()
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null)
  const all = useMemo(() => bullRows(data.rows), [data.rows])
  const shown = useMemo(() => bullFilter(all, params), [all, params])
  const options = useMemo(() => bullOptions(all, params), [all, params])
  const archiveFrom = data.rows.map((row) => row.archiveFrom).find((value) => typeof value === 'string')
  const ongoing = shown.filter((row) => row.ongoing).length
  const top = barScale(shown.map((row) => row.changePercent ?? 0))

  const set = (key: keyof BullParams) => (value: string) => {
    setNotice(null)
    onParam?.(key, value)
  }
  const monthName = (month: string) => t`${Number(month)} 月`
  const yearOptions: [string, string][] = [
    [ALL, t`全部年份`],
    ...options.years.map(({ value, count }): [string, string] => [value, t`${value} 年 · ${count}`]),
  ]
  const monthOptions: [string, string][] = [
    [ALL, t`全部月份`],
    ...options.months.map(({ value, count }): [string, string] => [value, `${monthName(value)} · ${count}`]),
  ]
  const themeOptions: [string, string][] = [
    [ALL, t`全部题材`],
    ...options.themes.map(({ value, count }): [string, string] => [value, `${value} · ${count}`]),
    ...(options.noTheme > 0 || params.theme === NO_THEME
      ? [[NO_THEME, t`无题材 · ${options.noTheme}`] as [string, string]]
      : []),
  ]

  // 列序就是窄格收列的优先级（名称、第一个数列，再按声明顺序）：涨幅是主角，其次见顶、起点，题材与涨停在后。
  const columns: TableColumn[] = [
    { key: 'name', label: t`品种`, item: 'symbol', maxWidth: NAME_MAX_PX },
    { key: 'changePercent', label: t`涨幅`, format: 'percent', digits: 1, item: 'bar', max: top || 1 },
    { key: 'peakText', label: t`见顶`, format: 'text', pin: true },
    { key: 'startDate', label: t`起点`, format: 'text', pin: true },
    { key: 'limitUps', label: t`涨停次数`, format: 'number', digits: 0, signed: false },
    { key: 'maxStreak', label: t`最高连板`, item: 'streak' },
    { key: 'themeText', label: t`题材`, format: 'text', maxWidth: THEME_MAX_PX },
    // 板块标（A 股件）：20cm、30cm、北交所、ST 各画一个标，主板不画；ST 按名称认。
    { key: 'code', label: t`板块`, item: 'board', nameKey: 'name' },
  ]
  const rows = shown.map((row) => ({
    ...row,
    peakText: row.ongoing ? t`${row.peakDate} 进行中` : row.peakDate,
    themeText: row.theme ?? '—',
  }))

  const pick = (row: TableRow) => {
    const found = shown.find((item) => item.symbol === row.symbol && item.startDate === row.startDate)
    if (!found) return
    const result = onShow(found)
    if (result === null) return
    setNotice(
      result.ok
        ? { text: t`图上框出 ${found.name}：${found.startDate} 起到 ${found.peakDate} 见顶`, failed: false }
        : { text: result.message ?? t`没摆成`, failed: true },
    )
  }

  if (data.rows.length === 0 && data.reason)
    return (
      <p className="kc-an-table-reason is-unavailable">
        <ReasonText reason={data.reason} />
      </p>
    )
  const filtered = params.year !== ALL || params.month !== ALL || params.theme !== ALL
  return (
    <div className="kc-an-bull">
      {onParam && (
        <div className="kc-an-bull-controls">
          <Segmented
            size="sm"
            label={t`区间`}
            value={params.days}
            options={[
              ['10', t`10 日`],
              ['20', t`20 日`],
              ['60', t`60 日`],
            ]}
            onValue={set('days')}
          />
          <Select
            label={t`见顶年份`}
            value={params.year}
            options={yearOptions}
            onValue={set('year')}
            width={SELECT_PX}
          />
          <Select
            label={t`见顶月份`}
            value={params.month}
            options={monthOptions}
            onValue={set('month')}
            width={SELECT_PX}
          />
          <Select
            label={t`题材`}
            value={params.theme}
            options={themeOptions}
            onValue={set('theme')}
            width={SELECT_PX}
          />
        </div>
      )}
      <div className="kc-an-bull-bar">
        <span className="kc-an-bull-sum">
          {[
            archiveFrom ? t`日线存档从 ${archiveFrom} 起` : null,
            filtered ? t`前 ${all.length} 段里筛出 ${shown.length} 段` : t`共 ${all.length} 段`,
            ongoing > 0 ? t`进行中 ${ongoing} 段` : null,
          ]
            .filter((part) => part !== null)
            .join(' · ')}
        </span>
        <span className={`kc-an-bull-notice${notice?.failed ? ' is-failed' : ''}`} role="status">
          {notice?.text ?? ''}
        </span>
      </div>
      <DataTable
        columns={columns}
        sections={[{ key: 'all', rows }]}
        reason={data.reason}
        stale={data.stale}
        exchangeZone={data.exchangeZone}
        cn={data.cn}
        empty={
          filtered
            ? t`这个年月或题材里没有入榜的段（只在前 ${all.length} 段里筛），换个筛选试试`
            : t`日线存档里还没有涨幅为正的段`
        }
        onRow={pick}
        rowLabel={(row) => t`在图上看 ${String(row.name)} 这一段`}
        symbolOf={(row) => (typeof row.symbol === 'string' ? row.symbol : undefined)}
        actions={actions}
      />
    </div>
  )
}
