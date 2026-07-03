'use client'

// PanelType: 'journal'
// PANEL_META 建议: journal: { label: '交易日志', icon: 'fact_check', w: 8, h: 14, minW: 6, minH: 10 }
// COMMAND_PANELS 建议: JRNL: 'journal'
// 分类: 交易
// 符号无关（symbol-free）—— ATAS「统计数据」风格：净盈亏/胜率/交易日历/高级统计/品种业绩
// 均从 lib/journal-data.ts 的同一笔交易集合派生，保证互相一致。
// （集成者据此在 dashboard.tsx 注册表接线）

import { useMemo, useState } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { fmtChange, fmtPct } from '@/lib/market-data'
import { generateJournal, type JournalDay } from '@/lib/journal-data'
import { PanelShell } from '../panel-shell'
import styles from './journal.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

const THEME_FALLBACK = { up: '#26a69a', down: '#ef5350', text: '#9598a1', grid: '#2a2e39' }

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function readTheme() {
  return {
    up: cssVar('--term-up') || THEME_FALLBACK.up,
    down: cssVar('--term-down') || THEME_FALLBACK.down,
    text: cssVar('--term-chart-text') || THEME_FALLBACK.text,
    grid: cssVar('--term-chart-grid') || THEME_FALLBACK.grid,
  }
}

const TOOLTIP_STYLE = {
  background: 'var(--md-sys-color-surface-container-high)',
  border: '1px solid var(--md-sys-color-outline-variant)',
  color: 'var(--md-sys-color-on-surface)',
  borderRadius: 4,
  fontSize: 12,
} as const

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日']

type CurveMode = 'cum' | 'daily'

function buildCalendarWeeks(days: JournalDay[], monthOffset: number): (JournalDay | null)[][] {
  const byDate = new Map(days.map((d) => [d.date, d]))
  const now = new Date()
  const monthDate = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1)
  const year = monthDate.getFullYear()
  const month = monthDate.getMonth()
  const firstDay = new Date(year, month, 1)
  const lastDay = new Date(year, month + 1, 0)
  // 周一为一周起点
  const leadingBlanks = (firstDay.getDay() + 6) % 7

  const cells: (JournalDay | null)[] = []
  for (let i = 0; i < leadingBlanks; i++) cells.push(null)
  for (let d = 1; d <= lastDay.getDate(); d++) {
    const dt = new Date(year, month, d)
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    cells.push(byDate.get(key) ?? { date: key, pnl: 0, trades: 0 })
  }
  while (cells.length % 7 !== 0) cells.push(null)

  const weeks: (JournalDay | null)[][] = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

export function JournalPanel({ onClose }: { onClose?: () => void }) {
  const journal = useMemo(() => generateJournal('journal-default'), [])
  const { stats, equityCurve, bySymbol } = journal

  const [curveMode, setCurveMode] = useState<CurveMode>('cum')
  const [monthOffset, setMonthOffset] = useState(0)

  const theme = readTheme()
  const netUp = stats.netPnl >= 0

  const weeks = useMemo(() => buildCalendarWeeks(journal.days, monthOffset), [journal.days, monthOffset])
  const monthLabel = useMemo(() => {
    const now = new Date()
    const d = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1)
    return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`
  }, [monthOffset])

  const symbolBarData = bySymbol.slice(0, 10)

  return (
    <PanelShell
      icon="fact_check"
      title="交易日志"
      hint="统计数据 · JRNL"
      onClose={onClose}
      bodyClassName={styles.body}
    >
      {/* (a) 顶部统计卡片行 */}
      <div className={styles.statRow}>
        <div className={styles.statCard}>
          <span className={`${styles.statLabel} md-typescale-label-small`}>净盈亏</span>
          <span className={`${styles.statValue} md-typescale-title-medium ${netUp ? 'value-up' : 'value-down'}`}>
            {fmtChange(stats.netPnl)}
          </span>
        </div>
        <div className={styles.statCard}>
          <span className={`${styles.statLabel} md-typescale-label-small`}>胜率</span>
          <span className={`${styles.statValue} md-typescale-title-medium`}>{stats.winRate.toFixed(1)}%</span>
          <span className={`${styles.statSub} md-typescale-body-small`}>
            {stats.wins} 胜 · {stats.losses} 负
          </span>
        </div>
        <div className={styles.statCard}>
          <span className={`${styles.statLabel} md-typescale-label-small`}>利润系数</span>
          <span className={`${styles.statValue} md-typescale-title-medium`}>{stats.profitFactor.toFixed(2)}</span>
        </div>
        <div className={styles.statCard}>
          <span className={`${styles.statLabel} md-typescale-label-small`}>平均盈亏</span>
          <span className={`${styles.statValue} md-typescale-body-medium`}>
            <span className="value-up">{fmtChange(stats.avgWin)}</span>
            {' · '}
            <span className="value-down">{fmtChange(stats.avgLoss)}</span>
          </span>
        </div>
        <div className={styles.statCard}>
          <span className={`${styles.statLabel} md-typescale-label-small`}>最大回撤</span>
          <span className={`${styles.statValue} md-typescale-title-medium value-down`}>
            -{fmtChange(stats.maxDrawdown).replace('+', '').replace('-', '')}
          </span>
        </div>
      </div>

      {/* (b) 业绩曲线 */}
      <div className={styles.section}>
        <div className={styles.sectionHead}>
          <span className="md-typescale-label-medium">业绩</span>
          <div className="screener-filters no-drag" style={{ padding: 0, border: 'none' }}>
            <button
              type="button"
              className={`chip-btn md-typescale-label-small ${curveMode === 'cum' ? 'chip-active' : ''}`}
              onClick={() => setCurveMode('cum')}
            >
              累计盈亏
            </button>
            <button
              type="button"
              className={`chip-btn md-typescale-label-small ${curveMode === 'daily' ? 'chip-active' : ''}`}
              onClick={() => setCurveMode('daily')}
            >
              每日盈亏
            </button>
          </div>
        </div>
        <div className={styles.chartBox}>
          <ResponsiveContainer width="100%" height="100%">
            {curveMode === 'cum' ? (
              <AreaChart data={equityCurve} margin={{ top: 6, right: 8, bottom: 0, left: -12 }}>
                <defs>
                  <linearGradient id="journalCumFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={netUp ? theme.up : theme.down} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={netUp ? theme.up : theme.down} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.grid} />
                <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: theme.text, fontSize: 9 }} interval={13} />
                <YAxis axisLine={false} tickLine={false} tick={{ fill: theme.text, fontSize: 9 }} />
                <ReferenceLine y={0} stroke={theme.grid} strokeDasharray="2 2" />
                <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => [fmtChange(Number(v ?? 0)), '累计盈亏']} />
                <Area
                  type="monotone"
                  dataKey="equity"
                  stroke={netUp ? theme.up : theme.down}
                  strokeWidth={2}
                  fill="url(#journalCumFill)"
                />
              </AreaChart>
            ) : (
              <BarChart data={equityCurve} margin={{ top: 6, right: 8, bottom: 0, left: -12 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.grid} />
                <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: theme.text, fontSize: 9 }} interval={13} />
                <YAxis axisLine={false} tickLine={false} tick={{ fill: theme.text, fontSize: 9 }} />
                <ReferenceLine y={0} stroke={theme.grid} strokeDasharray="2 2" />
                <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => [fmtChange(Number(v ?? 0)), '每日盈亏']} />
                <Bar dataKey="dailyPnl">
                  {equityCurve.map((p) => (
                    <Cell key={p.date} fill={p.dailyPnl >= 0 ? theme.up : theme.down} />
                  ))}
                </Bar>
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      </div>

      {/* (c) 交易日历 */}
      <div className={styles.section}>
        <div className={styles.sectionHead}>
          <span className="md-typescale-label-medium">交易日历</span>
          <div className={styles.monthNav}>
            <button type="button" className={`${styles.monthBtn} no-drag`} onClick={() => setMonthOffset((v) => v - 1)} aria-label="上月">
              <md-icon aria-hidden="true">chevron_left</md-icon>
            </button>
            <span className="md-typescale-label-small">{monthLabel}</span>
            <button type="button" className={`${styles.monthBtn} no-drag`} onClick={() => setMonthOffset((v) => v + 1)} aria-label="下月">
              <md-icon aria-hidden="true">chevron_right</md-icon>
            </button>
            {monthOffset !== 0 && (
              <button type="button" className={`chip-btn md-typescale-label-small no-drag`} onClick={() => setMonthOffset(0)}>
                本月
              </button>
            )}
          </div>
        </div>
        <div className={styles.calendar}>
          <div className={styles.calendarHeadRow}>
            {WEEKDAY_LABELS.map((w) => (
              <span key={w} className={`${styles.calendarHeadCell} md-typescale-label-small`}>
                周{w}
              </span>
            ))}
          </div>
          {weeks.map((week, wi) => (
            <div className={styles.calendarRow} key={wi}>
              {week.map((day, di) =>
                day == null ? (
                  <div key={di} className={`${styles.calendarCell} ${styles.calendarCellEmpty}`} />
                ) : (
                  <div
                    key={day.date}
                    className={`${styles.calendarCell} ${
                      day.trades === 0 ? styles.calendarCellNeutral : day.pnl >= 0 ? styles.calendarCellUp : styles.calendarCellDown
                    }`}
                  >
                    <span className={`${styles.calendarDate} md-typescale-body-small`}>{Number(day.date.slice(-2))}</span>
                    {day.trades > 0 && (
                      <>
                        <span className={`${styles.calendarPnl} md-typescale-label-small`}>{fmtChange(day.pnl)}</span>
                        <span className={`${styles.calendarCount} md-typescale-body-small`}>{day.trades} 笔</span>
                      </>
                    )}
                  </div>
                ),
              )}
            </div>
          ))}
        </div>
      </div>

      {/* (d) 高级统计 */}
      <div className={styles.section}>
        <span className="md-typescale-label-medium">高级统计</span>
        <div className={styles.advancedGrid}>
          {[
            { label: '每日盈亏', value: fmtChange(stats.netPnl / Math.max(1, stats.totalDays)) },
            { label: '最佳交易', value: fmtChange(stats.bestTrade), tone: 'up' as const },
            { label: '最差交易', value: fmtChange(stats.worstTrade), tone: 'down' as const },
            { label: '盈利天数', value: `${stats.winDays} / ${stats.totalDays}` },
            { label: '总佣金', value: fmtChange(-stats.totalCommission).replace('+', '-') },
            { label: '夏普比率', value: stats.sharpe.toFixed(2) },
            { label: '每日交易次数', value: stats.avgTradesPerDay.toFixed(1) },
            { label: '平均交易时长', value: `${stats.avgDurationMin} 分钟` },
            { label: '利润系数', value: stats.profitFactor.toFixed(2) },
            { label: '最大连续盈利', value: `${stats.maxWinStreak} 笔`, tone: 'up' as const },
            { label: '最大连续亏损', value: `${stats.maxLossStreak} 笔`, tone: 'down' as const },
          ].map((row) => (
            <div className={styles.advancedRow} key={row.label}>
              <span className={`${styles.advancedLabel} md-typescale-body-small`}>{row.label}</span>
              <span
                className={`${styles.advancedValue} md-typescale-label-medium ${
                  row.tone === 'up' ? 'value-up' : row.tone === 'down' ? 'value-down' : ''
                }`}
              >
                {row.value}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* (e) 品种业绩 */}
      <div className={`${styles.section} ${styles.sectionLast}`}>
        <span className="md-typescale-label-medium">品种业绩</span>
        <div className={styles.symbolChart}>
          <ResponsiveContainer width="100%" height={Math.max(120, symbolBarData.length * 26)}>
            <BarChart data={symbolBarData} layout="vertical" margin={{ top: 4, right: 24, bottom: 4, left: 4 }}>
              <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={theme.grid} />
              <XAxis type="number" axisLine={false} tickLine={false} tick={{ fill: theme.text, fontSize: 9 }} />
              <YAxis
                type="category"
                dataKey="symbol"
                axisLine={false}
                tickLine={false}
                tick={{ fill: theme.text, fontSize: 10 }}
                width={70}
              />
              <ReferenceLine x={0} stroke={theme.grid} />
              <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => [fmtChange(Number(v ?? 0)), '盈亏']} />
              <Bar dataKey="pnl">
                {symbolBarData.map((row) => (
                  <Cell key={row.symbol} fill={row.pnl >= 0 ? theme.up : theme.down} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const JOURNAL_SPEC: PanelSpec<'journal'> = {
  type: 'journal',
  component: JournalPanel,
  meta: {
    label: '交易日志',
    icon: 'fact_check',
    w: 8,
    h: 14,
    minW: 6,
    minH: 10,
    lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' },
  },
  commands: ['JRNL', 'STAT'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
