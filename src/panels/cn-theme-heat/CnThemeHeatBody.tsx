// SPDX-License-Identifier: AGPL-3.0-only
import { ThemeHeatMatrix } from '@katana-ui/react/quant'
import {
  sortThemeTrends,
  themeTrends,
  themeTrendSummary,
  THEME_TREND_SORTS,
  type ThemeTrend,
  type ThemeTrendSort,
  type ThemeVerdict,
} from '@katanaview/market/cn-theme-trend'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { useLingui } from '@lingui/react/macro'
import {
  useLayoutEffect,
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import '../../styles/cn-theme-heat.css'
import { Segmented } from '../../ui/Segmented'
import { PanelState } from '../kit/PanelState'
import { useCnThemeDataset, type CnSnapshot } from '../kit/table/use-cn-columns'
import type { PanelContext } from '../kit/types'
import {
  changeText,
  countText,
  dayLabel,
  heatRows,
  liftText,
  matrixDays,
  themeMembers,
  verdictTone,
} from './cn-theme-heat-model'
import { RowSlots, VerdictMark } from './RowSlots'
import { useRowFlip } from './use-row-flip'

// 题材升温退潮（#3145）主体。对齐卡见 issue：件是 KatanaUI 的 ThemeHeatMatrix，数据是 cn.themeMatrix（题材 × 最近 5 个交易日的涨停只数）
// 与 cn.themes（当日成员与龙头）；判定口径在市场包 cn-theme-trend.ts。做图照 KatanaUI#546「可视化页面逐个看过之后的结论（2026-12-24）」六条：
// 图上方先给读数（悬停 / 聚焦一个题材时换成它的）、颜色敢给（面积用件的中性五档，涨跌色只给行首记号与走势末点）、
// 换序时行滑到新位置（use-row-flip.ts）、聚焦时别的行压暗、图下直接给答案（升温最快 / 退潮 / 今日新晋，点了聚焦）。
// 悬停一格时那一天的列头点亮、读数里那一天加粗（一条线管全图：扫到哪天，读数指到哪天）。
// 功能参照 Arc 的 Cohort retention（uiarc.dev/components/blocks/cohort-retention，2026-12-25 读，只看页面与交互：上方读数、悬停十字压暗）。
// 取不到写原因，某天没取到的格子空着（不当 0），不画样本（决策记录 0009）。

const isSort = (value: unknown): value is ThemeTrendSort => THEME_TREND_SORTS.includes(value as ThemeTrendSort)

export function CnThemeHeatBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const matrix = useCnThemeDataset('cn.themeMatrix', true)
  const themes = useCnThemeDataset('cn.themes', true)
  if (matrix.status === 'unavailable')
    return (
      <PanelState tag={t`未连接`} title={t`取不到题材轮动矩阵`}>
        <p>{matrix.reason}</p>
        <p>{t`题材升温退潮只画本机服务给的涨停题材数据，不放样本数据。`}</p>
      </PanelState>
    )
  if (matrix.status !== 'ready') return <PanelState tag={t`加载中`} title={t`正在取题材轮动矩阵`} />
  return <ThemeHeat ctx={ctx} rows={matrix.rows} asOf={matrix.asOf} themes={themes} />
}

function ThemeHeat({
  ctx,
  rows,
  asOf,
  themes,
}: {
  ctx: PanelContext
  rows: readonly Record<string, unknown>[]
  asOf: number
  themes: CnSnapshot
}) {
  const { t } = useLingui()
  const sort: ThemeTrendSort = isSort(ctx.settings.sort) ? ctx.settings.sort : 'today'
  const [plot, setPlot] = useState<HTMLDivElement | null>(null)
  const [hovered, setHovered] = useState<{ theme: string; col: number | null } | null>(null)
  const [focused, setFocused] = useState<string | null>(null)
  const capture = useRowFlip(plot)

  const days = useMemo(() => matrixDays(asOf), [asOf])
  const trends = useMemo(() => themeTrends(rows as readonly DatasetRow[], days.length), [rows, days.length])
  const sorted = useMemo(() => sortThemeTrends(trends, sort), [trends, sort])
  const summary = useMemo(() => themeTrendSummary(trends), [trends])
  const byTheme = useMemo(() => new Map(trends.map((trend) => [trend.theme, trend])), [trends])
  const matrixRows = useMemo(() => heatRows(sorted), [sorted])
  // 整列没取到的天（那天的涨停原因表取不到）：列空着，图下写明是哪天，免得当成那天没有涨停。
  const missing = days.filter((_, index) => trends.length > 0 && trends.every((trend) => trend.cells[index] === null))
  // 前 1 日有涨停的题材数（读数格「较前 1 日」）；那天整列没取到是 null。
  const prev = days.length - 2
  const prevThemes =
    prev < 0 || missing.includes(days[prev]!) ? null : trends.filter((trend) => (trend.cells[prev] ?? 0) > 0).length

  // 聚焦的题材在数据刷新后没了（换了交易日），清掉。
  const focusedTrend = focused === null ? undefined : byTheme.get(focused)
  const hoveredTrend = hovered === null ? undefined : byTheme.get(hovered.theme)
  // 读数跟悬停走，没悬停跟聚焦走；压暗同理。
  const active = hoveredTrend ?? focusedTrend
  const focusCol = hoveredTrend ? (hovered?.col ?? null) : null

  const verdictNames: Record<ThemeVerdict, string> = {
    rising: t`升温`,
    fading: t`退潮`,
    new: t`新晋`,
    flat: t({ message: '持平', context: '题材走向' }),
    unknown: t`判不了`,
  }
  const missingLabel = t({ message: '缺', context: '这天没取到数据' })
  const sortNames: Record<ThemeTrendSort, string> = { today: t`当日只数`, total: t`5 日合计`, lift: t`升温幅度` }

  // 压暗：在件画的行上打标记（件没有受控的聚焦行，见 RowSlots.tsx 的说明），CSS 按 data-kc-active 把别的行退到背景。
  useLayoutEffect(() => {
    if (!plot) return
    for (const row of plot.querySelectorAll<HTMLElement>('.k-theme-heat-row[data-theme]')) {
      if (active && row.dataset.theme === active.theme) row.dataset.kcActive = ''
      else delete row.dataset.kcActive
    }
    plot.querySelectorAll<HTMLElement>('.k-theme-heat-date').forEach((head, col) => {
      if (col === focusCol) head.dataset.kcCol = ''
      else delete head.dataset.kcCol
      // 整列没取到的那天：列头标「缺」（CSS 的 ::after 读这个属性，字跟界面语言走），格子保持全空。
      if (missing.includes(days[col] ?? '')) head.dataset.kcMissing = missingLabel
      else delete head.dataset.kcMissing
    })
  })

  const focus = (theme: string | null) => {
    setFocused(theme)
    setHovered(null)
  }
  const toggle = (theme: string) => focus(focused === theme ? null : theme)

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.target as Element
    const row = target.closest<HTMLElement>('.k-theme-heat-row[data-theme]')
    const cell = target.closest<HTMLElement>('[data-col-index]')
    const theme = row?.dataset.theme ?? null
    const col = cell ? Number(cell.dataset.colIndex) : null
    if (theme === hovered?.theme && col === hovered?.col) return
    setHovered(theme === null ? null : { theme, col })
  }
  // 点题材名（件的行头不是格子，不走 onSelect）也聚焦；点格子由 onSelect 管。
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as Element
    if (target.closest('[data-col-index]')) return
    const theme = target.closest<HTMLElement>('.k-theme-heat-row[data-theme]')?.dataset.theme
    if (theme) toggle(theme)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && focused !== null) {
      event.stopPropagation()
      focus(null)
    }
  }

  const focusedIndex = focusedTrend ? sorted.indexOf(focusedTrend) : -1
  const sparkLabel = (trend: ThemeTrend) =>
    t`${trend.theme}：5 日 ${trend.cells.map(countText).join('、')}，前 4 日均 ${countText(trend.prior)} → 当日 ${countText(trend.today)}，${verdictNames[trend.verdict]}`

  return (
    <div className="kc-cth" role="region" aria-label={t`题材升温退潮`} onKeyDown={onKeyDown}>
      <Readout
        trend={active}
        col={focusCol}
        days={days}
        summary={summary}
        prevThemes={prevThemes}
        verdictNames={verdictNames}
        focused={active !== undefined}
      />
      <div className="kc-cth-bar">
        <span>{t`排序`}</span>
        <Segmented
          size="sm"
          label={t`排序`}
          value={sort}
          options={THEME_TREND_SORTS.map((id) => [id, sortNames[id]] as const)}
          onValue={(value) => {
            capture()
            ctx.dispatch({ type: 'set', key: 'sort', value })
          }}
        />
        <span className="kc-cth-asof">{t`交易日 ${days[days.length - 1] ?? ''}`}</span>
      </div>
      <div
        className="kc-cth-plot"
        ref={setPlot}
        data-focus={active ? '' : undefined}
        style={{ '--kc-cth-days': days.length } as CSSProperties}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setHovered(null)}
        onClick={onClick}
      >
        <ThemeHeatMatrix
          dates={days.map(dayLabel)}
          rows={matrixRows}
          selected={focusedIndex >= 0 ? { row: focusedIndex, col: days.length - 1 } : null}
          onSelect={(row) => toggle(row.id)}
          labels={{
            grid: t`题材 × 最近 ${days.length} 个交易日的涨停只数，按${sortNames[sort]}排`,
            theme: t`题材`,
            rank: (rank) => `#${rank}`,
            cell: (row, date, count) =>
              count === null
                ? t`${row.name} ${date}：没取到数据`
                : t`${row.name} ${date}：涨停 ${count} 只，${verdictNames[byTheme.get(row.id)?.verdict ?? 'unknown']}`,
            legend: { low: t({ message: '少', context: '涨停只数' }), high: t({ message: '多', context: '涨停只数' }) },
            empty: t`这 5 个交易日都没有涨停题材`,
          }}
        />
        <RowSlots plot={plot} trends={sorted} sparkLabel={sparkLabel} />
      </div>
      {focusedTrend ? (
        <FocusDetail
          trend={focusedTrend}
          themes={themes}
          verdictNames={verdictNames}
          onClose={() => focus(null)}
          onLeader={(symbol) => ctx.dispatch({ type: 'symbol', symbol })}
        />
      ) : (
        <Answers summary={summary} onPick={(theme) => focus(theme)} />
      )}
      {missing.length > 0 && (
        <p className="kc-cth-missing">{t`${missing.map(dayLabel).join('、')} 没取到数据，那一列空着（不是没有涨停）。`}</p>
      )}
      <p className="kc-cth-note">
        {t`判定：当日比前 4 日（取到的天）平均只数，当日至少 2 只、多出至少 2 只且到 1.5 倍算升温，反过来算退潮；前 4 日都是 0、当日至少 2 只算新晋。门槛是起步值，待定。某天没取到的格子空着，不当 0。`}
      </p>
    </div>
  )
}

/** 一块读数格：上面一行小字是名目，中间大号的数，下面一行小字写变化。 */
function Tile({
  label,
  value,
  sub,
  tone,
  subTone,
  mark,
  wide,
}: {
  /** 窄面板里占两列（放题材名的格）。 */
  wide?: boolean
  label: string
  value: ReactNode
  sub: ReactNode
  tone?: 'up' | 'down'
  subTone?: 'up' | 'down'
  mark?: ReactNode
}) {
  return (
    <div className="kc-cth-tile" data-wide={wide || undefined}>
      <dt>
        {mark}
        {label}
      </dt>
      <dd className="kc-cth-tile-value" data-tone={tone}>
        {value}
      </dd>
      <dd className="kc-cth-tile-sub" data-tone={subTone}>
        {sub}
      </dd>
    </div>
  )
}

/**
 * 图上方读数（六条之一），照 Arc Cohort retention 的 KPI 区做成几块读数格：大号的数，下面一行写变化。
 * 没悬停：涨停题材数（较前 1 日）、最热题材（前 4 日均→当日）、升温 / 退潮 / 新晋各几个（最快的是谁）；
 * 悬停或聚焦一个题材：题材与判定、当日只数（前 1 日）、前 4 日均→当日（变化）、5 日只数（悬停的那天加粗）。
 */
function Readout({
  trend,
  col,
  days,
  summary,
  prevThemes,
  verdictNames,
  focused,
}: {
  trend: ThemeTrend | undefined
  col: number | null
  days: readonly string[]
  summary: ReturnType<typeof themeTrendSummary>
  prevThemes: number | null
  verdictNames: Record<ThemeVerdict, string>
  focused: boolean
}) {
  const { t } = useLingui()
  const pieces = (n: number | null) => t({ message: `${countText(n)} 只`, context: '涨停只数' })
  if (trend) {
    const tone = verdictTone(trend.verdict)
    const yesterday = trend.cells.length > 1 ? (trend.cells[trend.cells.length - 2] ?? null) : null
    return (
      <div className="kc-cth-readout" role="status" aria-live="polite" data-focused={focused || undefined}>
        <dl className="kc-cth-tiles">
          <Tile
            wide
            label={t`题材`}
            value={<span className="kc-cth-scope">{trend.theme}</span>}
            sub={verdictNames[trend.verdict]}
            subTone={tone}
            mark={<VerdictMark trend={trend} />}
          />
          <Tile label={t`当日`} value={pieces(trend.today)} sub={t`前 1 日 ${countText(yesterday)}`} />
          <Tile
            label={t`前 4 日均 → 当日`}
            value={changeText(trend)}
            tone={tone}
            sub={t`变化 ${liftText(trend.lift)}`}
            subTone={tone}
          />
          <Tile
            label={t`5 日`}
            value={
              <span className="kc-cth-days">
                {trend.cells.map((cell, index) => (
                  <span key={days[index]} data-col={index === col || undefined} title={days[index]}>
                    {countText(cell)}
                  </span>
                ))}
              </span>
            }
            sub={col === null ? t`最右是当日` : t`悬停 ${days[col] ?? ''}`}
          />
        </dl>
      </div>
    )
  }
  const diff = summary.themesToday !== null && prevThemes !== null ? summary.themesToday - prevThemes : null
  const fastest = (list: readonly ThemeTrend[]) => (list[0] ? t`最快 ${list[0].theme}` : '—')
  return (
    <div className="kc-cth-readout" role="status" aria-live="polite">
      <dl className="kc-cth-tiles">
        <Tile
          label={t`涨停题材`}
          value={summary.themesToday === null ? '—' : summary.themesToday}
          sub={diff === null ? t`前 1 日没取到` : t`较前 1 日 ${liftText(diff)}`}
        />
        <Tile
          wide
          label={t`最热`}
          value={
            summary.hottest ? (
              <>
                <span className="kc-cth-scope">{summary.hottest.theme}</span>
                <small>{pieces(summary.hottest.today)}</small>
              </>
            ) : (
              '—'
            )
          }
          sub={summary.hottest ? changeText(summary.hottest) : '—'}
          subTone={summary.hottest ? verdictTone(summary.hottest.verdict) : undefined}
        />
        <Tile
          label={t`升温`}
          value={summary.counts.rising}
          tone={summary.counts.rising > 0 ? 'up' : undefined}
          sub={fastest(summary.rising)}
        />
        <Tile
          label={t`退潮`}
          value={summary.counts.fading}
          tone={summary.counts.fading > 0 ? 'down' : undefined}
          sub={fastest(summary.fading)}
        />
        <Tile
          label={t`新晋`}
          value={summary.counts.new}
          tone={summary.counts.new > 0 ? 'up' : undefined}
          sub={summary.fresh[0] ? summary.fresh[0].theme : '—'}
        />
      </dl>
    </div>
  )
}

/** 图下答案（六条之六）：升温最快 3 个、退潮 3 个、今日新晋，每条写只数变化（基准→当日），点一条聚焦。 */
function Answers({
  summary,
  onPick,
}: {
  summary: ReturnType<typeof themeTrendSummary>
  onPick: (theme: string) => void
}) {
  const { t } = useLingui()
  const sections = [
    { title: t`升温最快`, empty: t`没有升温的题材`, rows: summary.rising },
    { title: t`退潮`, empty: t`没有退潮的题材`, rows: summary.fading },
    { title: t`今日新晋`, empty: t`没有新晋的题材`, rows: summary.fresh },
  ]
  return (
    <div className="kc-cth-answers">
      {sections.map((section) => (
        <section key={section.title} className="kc-cth-answer" aria-label={section.title}>
          <h3>{section.title}</h3>
          {section.rows.length === 0 ? (
            <p className="kc-cth-empty">{section.empty}</p>
          ) : (
            <ol>
              {section.rows.map((trend) => (
                <li key={trend.theme}>
                  <button
                    type="button"
                    className="kc-cth-row"
                    aria-label={t`聚焦${trend.theme}：前 4 日均 ${countText(trend.prior)} 只，当日 ${countText(trend.today)} 只`}
                    onClick={() => onPick(trend.theme)}
                  >
                    <VerdictMark trend={trend} />
                    <span className="kc-cth-row-name">{trend.theme}</span>
                    <span className="kc-cth-row-value" data-tone={verdictTone(trend.verdict)}>
                      {changeText(trend)}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </section>
      ))}
    </div>
  )
}

/** 聚焦一个题材时图下的明细：当日成员与龙头（cn.themes）；取不到写原因。 */
function FocusDetail({
  trend,
  themes,
  verdictNames,
  onClose,
  onLeader,
}: {
  trend: ThemeTrend
  themes: CnSnapshot
  verdictNames: Record<ThemeVerdict, string>
  onClose: () => void
  onLeader: (symbol: string) => void
}) {
  const { t } = useLingui()
  const members = themes.status === 'ready' ? themeMembers(themes.rows, trend.theme) : null
  let body
  if (themes.status === 'unavailable') body = <p className="kc-cth-empty">{t`取不到当日成员：${themes.reason}`}</p>
  else if (themes.status !== 'ready') body = <p className="kc-cth-empty">{t`正在取当日成员`}</p>
  else if (!members) body = <p className="kc-cth-empty">{t`当日这个题材没有涨停，没有成员可列`}</p>
  else
    body = (
      <>
        <p className="kc-cth-detail-line">
          {t`当日涨停 ${countText(members.count)} 只，最高 ${countText(members.maxStreak)} 板`}
        </p>
        <div className="kc-cth-detail-line">
          <span className="kc-cth-detail-key">{t`龙头`}</span>
          {members.leader && members.leaderSymbol ? (
            <button
              type="button"
              className="kc-cth-leader"
              aria-label={t`联动龙头 ${members.leader}`}
              onClick={() => onLeader(members.leaderSymbol!)}
            >
              {members.leader}
            </button>
          ) : (
            <span>{members.leader ?? '—'}</span>
          )}
        </div>
        <div className="kc-cth-detail-line">
          <span className="kc-cth-detail-key">{t`成员`}</span>
          <ul className="kc-cth-members">
            {members.members.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
          {members.count !== null && members.count > members.members.length && (
            <span className="kc-cth-more">{t`共 ${members.count} 只，列前 ${members.members.length} 只`}</span>
          )}
        </div>
      </>
    )
  return (
    <section className="kc-cth-detail" aria-label={t`${trend.theme}的当日成员`}>
      <header>
        <VerdictMark trend={trend} />
        <h3>{trend.theme}</h3>
        <span data-tone={verdictTone(trend.verdict)}>
          {verdictNames[trend.verdict]} {changeText(trend)}
        </span>
        <button type="button" className="kc-cth-close" onClick={onClose}>
          {t`看全部`}
        </button>
      </header>
      {body}
    </section>
  )
}
