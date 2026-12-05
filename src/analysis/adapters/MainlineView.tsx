// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, type GridColumn, type GridColumnLayout, type SortSpec } from '@katana-ui/react/blocks'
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

/** 格子比这窄时热力条只画近 10 日（选的天数不变，排行照旧按选的算）。依据：推导——题材 160、主线分 56、连榜 48、30 日 × 10px 热力条 300，加内距约 600。 */
const WIDE_STRIP_PX = 600
const NARROW_STRIP_DAYS = 10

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
  const narrow = width !== null && width < WIDE_STRIP_PX
  const shownFrom = narrow ? Math.max(0, status.length - NARROW_STRIP_DAYS) : 0
  const shownDays = status.slice(shownFrom)
  const step = shownDays.length <= 10 ? 14 : shownDays.length <= 20 ? 11 : 9
  const lastDay = status.at(-1)
  const missingDays = status.filter((day) => !day.covered)
  const leader = list[0]

  const dayOf = (row: Row): string | null => {
    const chosen = picked[row.id]
    if (chosen) return chosen
    for (let i = row.ranks.length - 1; i >= 0; i--) if (row.ranks[i] !== null) return status[i]?.date ?? null
    return null
  }

  const cellTitle = (row: Row, day: MainlineDayStatus, i: number) => {
    if (!day.covered) return day.missing ? t`${day.date}：没有数据（${day.missing}）` : t`${day.date}：没有数据`
    const rank = row.ranks[i]
    return rank === null || rank === undefined
      ? t`${day.date}：不在榜`
      : t`${day.date}：主线分 ${fixed1(row.scores[i] ?? null)}，第 ${rank} 名`
  }

  const strip = (row: Row) => (
    <span className="kc-ml-strip" style={{ '--kc-ml-step': `${step}px` } as CSSProperties}>
      {shownDays.map((day, k) => {
        const i = shownFrom + k
        const score = row.scores[i]
        const rank = row.ranks[i]
        const on = rank !== null && rank !== undefined
        const level = on && typeof score === 'number' ? Math.max(0.12, score / 100) : 0
        return (
          <button
            key={day.date}
            type="button"
            className={`kc-ml-cell${!day.covered ? ' is-missing' : on ? '' : ' is-off'}${rank === 1 ? ' is-top' : ''}${
              expanded.has(row.id) && dayOf(row) === day.date ? ' is-picked' : ''
            }`}
            style={{ '--kc-ml-level': `${Math.round(level * 100)}%` } as CSSProperties}
            title={cellTitle(row, day, i)}
            aria-label={cellTitle(row, day, i)}
            disabled={!on}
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
  const layout: GridColumnLayout[] = [
    { id: 'theme', label: t`题材`, width: 150, visible: true, fixed: true },
    { id: 'score', label: t`主线分`, width: 60, visible: true, align: 'end' },
    {
      id: 'strip',
      label: t`近 ${shownDays.length} 日`,
      width: Math.max(90, shownDays.length * step + 16),
      visible: true,
      sub: span,
    },
    { id: 'streak', label: t`连榜`, width: 48, visible: true, align: 'end' },
    { id: 'top1', label: t`榜首天数`, width: 64, visible: true, align: 'end' },
    { id: 'avg', label: t`日均分`, width: 56, visible: true, align: 'end' },
    { id: 'boards', label: t`最高板`, width: 52, visible: true, align: 'end' },
    { id: 'today', label: t`今日涨停`, width: 64, visible: true, align: 'end' },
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
          <span>{t`第 ${String(source.rank)} 名 · 主线分 ${fixed1(typeof source.score === 'number' ? source.score : null)}`}</span>
          <span>{t`涨停 ${String(source.limitUpCount)} 家 · 最高 ${String(source.maxBoards)} 板 · 梯队 ${String(source.rungs)} 档 · 二板以上 ${String(source.tier2Plus)} 家`}</span>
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
              {t`主线`} <b>{leader.theme}</b> {t`（榜首 ${leader.top1Days} 天）`}
            </>
          )}
        </span>
        {stale && <StaleNote className="is-inline" at={stale.at} reason={stale.reason} />}
      </div>
      {missingDays.length > 0 && (
        <p className="kc-ml-missing" title={missingDays.map((day) => t`${day.date}：${day.missing ?? '—'}`).join('\n')}>
          {t`${missingDays.length} 天没有数据（${missingDays.map((day) => short(day.date)).join('、')}），格子画斜线、不算进日均分；连榜遇到缺日断开`}
        </p>
      )}
      {list.length === 0 ? (
        <p className="kc-an-table-reason">
          {status.length === 0 ? '—' : t`这 ${status.length} 个交易日没有题材够得上门槛（当天至少 3 家涨停）`}
        </p>
      ) : (
        <DataGrid<Row>
          columns={columns}
          layout={layout}
          rows={list}
          rowId={(row) => row.id}
          label={t`主线排行`}
          sort={sort}
          onSortChange={setSort}
          density="compact"
          stretch
          fit
          selectable={false}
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
      )}
    </div>
  )
}
