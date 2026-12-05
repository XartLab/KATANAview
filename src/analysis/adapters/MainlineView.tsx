// SPDX-License-Identifier: AGPL-3.0-only
import {
  DataGrid,
  DataGridHostProvider,
  type GridColumn,
  type GridColumnLayout,
  type SortSpec,
} from '@katana-ui/react/blocks'
import {
  MAINLINE_WINDOWS,
  mainlineRanking,
  parseMainlineMembers,
  type MainlineDayStatus,
  type MainlineRankRow,
} from '@katanaview/market/cn-mainline'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { Problem } from '../../i18n/problem'
import { shownDay } from '../mainline-model'
import { useGridCountTexts } from '../../ui/grid-texts'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import { StaleNote } from '../../ui/StaleNote'
import type { Stale } from '../format'
import type { TableRow } from '../table-rows'
import '../../styles/mainline.css'

// 主线排行的一格（#2688，TSP E09 / E12、复盘吧 Z06）：排行表（题材、主线分、榜首天数、日均分、连榜、最高板、今日涨停、近 N 日热力条），
// 表头能点着排；点一行展开那天这个题材的涨停个股（点热力条的某一格换成那天），点个股联动同组的品种。
// 排行只拿所选交易日及以前的行（mainlineRanking 的 end，往日回放的第二道 PIT；服务端是第一道）。
// 手写热力条：DataGrid 的 heat 只给一格一个底色，画不了一格里一排日子（应搬到 KatanaUI，见 PR 正文）。

/**
 * 格子比这窄时只留题材、主线分、连榜与热力条（其余四列收起）。依据：推导——七列数加题材约 480px，再给热力条至少 10 天 × 8px 与内距，取 600。
 */
const NARROW_PX = 600
/** 列宽（px）：数列按表头字宽加内距量的（「30 日最高板」最宽，其次「榜首天数」「今日涨停」），推导；题材窄格里收到约 6 个汉字。 */
const WIDTHS = { theme: 150, themeNarrow: 96, score: 56, streak: 52, top1: 64, avg: 56, boards: 76, today: 64 } as const
/** 热力条一格的步长（格宽加 2px 间隔）：最小 8、最大 16。依据：推导——8px 时 30 天 240px 还能分清格子；宽格里 16px 起再宽一格像色块不像条（2026-12-05 截图看的）。 */
const STEP_MIN = 8
const STEP_MAX = 16
/** 格内左右内距加滚动条余量（px），推导：DataGrid compact 档格内左右各 6px，两列边界加一点余量。 */
const GRID_PAD = 28

type Row = MainlineRankRow & { id: string }

const short = (date: string) => date.slice(5)
const fixed1 = (value: number | null) => (value === null ? '—' : value.toFixed(1))

export function MainlineView({
  rows,
  reason,
  stale,
  end,
  days,
  onDays,
  onLink,
}: {
  rows: readonly TableRow[]
  reason?: string | Problem | null
  stale?: Stale | null
  /** 所选交易日（往日回放）；空串是最近一天。 */
  end: string
  days: number
  onDays?: (days: string) => void
  onLink: (symbol: string) => void
}) {
  const { t } = useLingui()
  const gridTexts = useGridCountTexts()
  const root = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    const element = root.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry?.contentRect.width ?? 0)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const [sort, setSort] = useState<SortSpec | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  /** 展开的行看哪一天（点热力条的格子换）；没点过是这个题材最后在榜的那天。 */
  const [picked, setPicked] = useState<Record<string, string>>({})

  const ranking = useMemo(
    () => mainlineRanking(rows as Parameters<typeof mainlineRanking>[0], end || undefined),
    [rows, end],
  )
  const status = ranking.days
  const list: Row[] = useMemo(() => ranking.rows.map((row) => ({ ...row, id: row.theme })), [ranking])
  // 热力条占剩下的宽：放得下全部天数就按宽摊开（每格最多 STEP_MAX），放不下只画最近能放下的那几天（表头写近几日，排行照旧按选的天数算）。
  const available = width ?? 900
  const narrow = available < NARROW_PX
  const fixedWidth = narrow
    ? WIDTHS.themeNarrow + WIDTHS.score + WIDTHS.streak
    : WIDTHS.theme + WIDTHS.score + WIDTHS.streak + WIDTHS.top1 + WIDTHS.avg + WIDTHS.boards + WIDTHS.today
  const room = Math.max(0, available - fixedWidth - GRID_PAD)
  const fit = Math.max(1, Math.floor(room / STEP_MIN))
  const shownFrom = Math.max(0, status.length - fit)
  const shownDays = status.slice(shownFrom)
  const step = Math.max(STEP_MIN, Math.min(STEP_MAX, Math.floor(room / Math.max(1, shownDays.length))))
  const [hover, setHover] = useState<{ theme: string; text: string } | null>(null)
  const lastDay = status.at(-1)
  const missingDays = status.filter((day) => !day.covered)
  const estimatedDays = status.filter((day) => day.covered && day.note)
  const leader = list[0]

  const dayOf = (row: Row): string | null => shownDay(picked[row.id], row.ranks, status)

  const cellTitle = (row: Row, day: MainlineDayStatus, i: number) => {
    if (!day.covered) return day.missing ? t`${day.date}：没有数据（${day.missing}）` : t`${day.date}：没有数据`
    const rank = row.ranks[i]
    const text =
      rank === null || rank === undefined
        ? t`${day.date}：不在榜`
        : t`${day.date}：主线分 ${fixed1(row.scores[i] ?? null)}，第 ${rank} 名`
    // 那天没有涨停池、板数按涨停原因估的：读数里写明（#2690 Codex P2）。
    return day.note ? t`${text}（板数按涨停原因估算）` : text
  }

  const strip = (row: Row) => (
    <span
      className="kc-ml-strip"
      style={{ '--kc-ml-step': `${step}px` } as CSSProperties}
      onPointerLeave={() => setHover(null)}
      onBlur={() => setHover(null)}
    >
      {shownDays.map((day, k) => {
        const i = shownFrom + k
        const score = row.scores[i]
        const rank = row.ranks[i]
        const on = rank !== null && rank !== undefined
        const level = on && typeof score === 'number' ? Math.max(0.12, score / 100) : 0
        const label = cellTitle(row, day, i)
        const enter = () => setHover({ theme: row.theme, text: label })
        const className = `kc-ml-cell${!day.covered ? ' is-missing' : on ? '' : ' is-off'}${rank === 1 ? ' is-top' : ''}${
          day.note ? ' is-estimated' : ''
        }${expanded.has(row.id) && dayOf(row) === day.date ? ' is-picked' : ''}`
        // 不在榜、没数据的格子不是按钮：点它等于点这一行（展开到默认那天），悬停照样出读数。
        if (!on) return <span key={day.date} className={className} aria-hidden="true" onPointerEnter={enter} />
        return (
          <button
            key={day.date}
            type="button"
            className={className}
            style={{ '--kc-ml-level': `${Math.round(level * 100)}%` } as CSSProperties}
            aria-label={label}
            onPointerEnter={enter}
            onFocus={enter}
            onClick={(event) => {
              event.stopPropagation()
              setPicked((current) => ({ ...current, [row.id]: day.date }))
              setExpanded((current) => new Set([...current, row.id]))
            }}
          />
        )
      })}
    </span>
  )

  const num = (value: number | null, digits = 0) => (value === null ? '—' : value.toFixed(digits))
  const columns: GridColumn<Row>[] = [
    {
      id: 'theme',
      type: 'custom',
      text: (row) => row.theme,
      sort: (row) => row.theme,
      cell: (row) => (
        <span className="kc-ml-theme" title={row.theme}>
          {row.theme}
        </span>
      ),
      priority: 1,
      rowHeader: true,
    },
    {
      id: 'score',
      type: 'custom',
      text: (row) => fixed1(row.score),
      sort: (row) => row.score ?? undefined,
      cell: (row) => <span className="kc-ml-num is-score">{fixed1(row.score)}</span>,
      priority: 2,
    },
    {
      id: 'strip',
      type: 'custom',
      text: (row) => row.scores.map((score) => (score === null ? '-' : score.toFixed(1))).join(' '),
      sort: (row) => row.scoreSum,
      cell: strip,
      priority: 3,
    },
    {
      id: 'streak',
      type: 'custom',
      text: (row) => num(row.streakDays),
      sort: (row) => row.streakDays ?? undefined,
      cell: (row) => <span className="kc-ml-num">{num(row.streakDays)}</span>,
      priority: 4,
    },
    {
      id: 'top1',
      type: 'custom',
      text: (row) => String(row.top1Days),
      sort: (row) => row.top1Days,
      cell: (row) => <span className="kc-ml-num">{row.top1Days || '—'}</span>,
      priority: 5,
    },
    {
      id: 'avg',
      type: 'custom',
      text: (row) => row.avgScore.toFixed(1),
      sort: (row) => row.avgScore,
      cell: (row) => <span className="kc-ml-num">{row.avgScore.toFixed(1)}</span>,
      priority: 6,
    },
    {
      id: 'boards',
      type: 'custom',
      text: (row) => String(row.maxBoards),
      sort: (row) => row.maxBoards,
      cell: (row) => <span className="kc-ml-num">{row.maxBoards}</span>,
      priority: 7,
    },
    {
      id: 'today',
      type: 'custom',
      text: (row) => num(row.todayCount),
      sort: (row) => row.todayCount ?? undefined,
      cell: (row) => <span className="kc-ml-num">{num(row.todayCount)}</span>,
      priority: 8,
    },
  ]
  const span = shownDays.length > 0 ? `${short(shownDays[0]!.date)} → ${short(shownDays.at(-1)!.date)}` : ''
  // 列序：题材、主线分、连榜、四列数，热力条放最后占剩下的宽；窄格收起四列数（连榜留着：看主线是不是还在延续）。
  const wideOnly = !narrow
  const layout: GridColumnLayout[] = [
    { id: 'theme', label: t`题材`, width: narrow ? WIDTHS.themeNarrow : WIDTHS.theme, visible: true, fixed: true },
    { id: 'score', label: t`主线分`, width: WIDTHS.score, visible: true, align: 'end' },
    { id: 'streak', label: t`连榜`, width: WIDTHS.streak, visible: true, align: 'end' },
    { id: 'top1', label: t`榜首天数`, width: WIDTHS.top1, visible: wideOnly, align: 'end' },
    { id: 'avg', label: t`日均分`, width: WIDTHS.avg, visible: wideOnly, align: 'end' },
    // 窗口里的最高板，跟展开行「当日最高」不是一个口径，列头写明几日（#2690 评审）。
    { id: 'boards', label: t`${status.length} 日最高板`, width: WIDTHS.boards, visible: wideOnly, align: 'end' },
    { id: 'today', label: t`今日涨停`, width: WIDTHS.today, visible: wideOnly, align: 'end' },
    {
      id: 'strip',
      label: t`近 ${shownDays.length} 日`,
      width: shownDays.length * step + 16,
      visible: true,
      sub: span,
    },
  ]

  const detail = (row: Row) => {
    const date = dayOf(row)
    const source = rows.find((item) => item.date === date && item.theme === row.theme)
    const members = parseMainlineMembers(source?.members as string | undefined)
    if (!date || !source) return <p className="kc-ml-detail-empty">{t`这个题材在窗口里没有在榜的日子`}</p>
    return (
      <div className="kc-ml-detail">
        <p className="kc-ml-detail-head">
          <b>{date}</b>
          {status.find((day) => day.date === date)?.note && (
            <span className="kc-ml-estimated">{t`板数按涨停原因估算`}</span>
          )}
          <span>{t`第 ${String(source.rank)} 名 · 主线分 ${fixed1(typeof source.score === 'number' ? source.score : null)}`}</span>
          <span>{t`涨停 ${String(source.limitUpCount)} 家 · 当日最高 ${String(source.maxBoards)} 板 · 梯队 ${String(source.rungs)} 档 · 二板以上 ${String(source.tier2Plus)} 家`}</span>
        </p>
        <ul className="kc-ml-members" aria-label={t`${row.theme} 在 ${date} 的涨停个股`}>
          {members.map((member, i) => (
            <li key={member.symbol}>
              <button
                type="button"
                className={`kc-ml-member${i === 0 ? ' is-leader' : ''}`}
                aria-label={t`联动到 ${member.name}`}
                onClick={() => onLink(member.symbol)}
              >
                <span className="kc-ml-member-name">{member.name}</span>
                <span className="kc-ml-member-streak">{member.streak > 1 ? t`${member.streak}板` : t`首板`}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  if (rows.length === 0 && reason)
    return (
      <p className="kc-an-table-reason is-unavailable">
        <ReasonText reason={reason} />
      </p>
    )
  return (
    <div className="kc-ml" ref={root}>
      <div className="kc-ml-bar">
        {onDays && (
          <Segmented
            size="sm"
            label={t`窗口`}
            value={String(days)}
            options={MAINLINE_WINDOWS.map((value) => [String(value), t`${value} 日`] as const)}
            onValue={onDays}
          />
        )}
        <span className="kc-ml-sum">
          {lastDay ? t`截至 ${lastDay.date}` : ''}
          {leader && leader.top1Days > 0 && (
            <>
              {' · '}
              {t`主线`} <b>{leader.theme}</b>
              {t`（榜首 ${leader.top1Days} 天）`}
            </>
          )}
        </span>
        {stale && <StaleNote className="is-inline" at={stale.at} reason={stale.reason} />}
        <span className="kc-ml-hover" aria-live="polite">
          {hover ? (
            <>
              <b>{hover.theme}</b> {hover.text}
            </>
          ) : null}
        </span>
      </div>
      {missingDays.length > 0 && (
        <p className="kc-ml-missing" title={missingDays.map((day) => t`${day.date}：${day.missing ?? '—'}`).join('\n')}>
          {t`${missingDays.length} 天没有数据（${missingDays.map((day) => short(day.date)).join('、')}），格子画斜线、不算进日均分；连榜遇到缺日断开`}
        </p>
      )}
      {estimatedDays.length > 0 && (
        <p
          className="kc-ml-missing kc-ml-estimated-days"
          title={estimatedDays.map((day) => t`${day.date}：${day.note ?? '—'}`).join('\n')}
        >
          {t`${estimatedDays.length} 天没取到涨停池（${estimatedDays.map((day) => short(day.date)).join('、')}），那天的板数按涨停原因里的「N天M板」估算，格子角上加点`}
        </p>
      )}
      {list.length === 0 ? (
        <p className="kc-an-table-reason">
          {status.length === 0 ? '—' : t`这 ${status.length} 个交易日没有题材够得上门槛（当天至少 3 家涨停）`}
        </p>
      ) : (
        <DataGridHostProvider value={{ texts: gridTexts }}>
          <DataGrid<Row>
            columns={columns}
            layout={layout}
            rows={list}
            rowId={(row) => row.id}
            label={t`主线排行`}
            sort={sort}
            onSortChange={(next) =>
              // 数列第一下按从大到小（看谁连榜最久、分最高），题材名第一下按字序。
              setSort(next && next.id !== sort?.id && next.id !== 'theme' ? { id: next.id, desc: true } : next)
            }
            density="compact"
            stretch={false}
            fit
            collapseColumns={false}
            onOpen={(row) =>
              setExpanded((current) => {
                const next = new Set(current)
                if (next.has(row.id)) next.delete(row.id)
                else next.add(row.id)
                return next
              })
            }
            renderSubRow={detail}
            expanded={expanded}
            onExpandedChange={(id, open) =>
              setExpanded((current) => {
                const next = new Set(current)
                if (open) next.add(id)
                else next.delete(id)
                return next
              })
            }
            rowProps={(row) => ({ 'data-theme': row.theme, 'aria-label': t`展开 ${row.theme} 的涨停个股` })}
            classNames={{ root: 'kc-ml-grid', subrow: 'kc-ml-subrow' }}
          />
        </DataGridHostProvider>
      )}
    </div>
  )
}
