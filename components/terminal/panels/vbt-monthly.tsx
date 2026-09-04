'use client'

// PanelType: 'vbtmonthly'
// PANEL_META 建议: vbtmonthly: { label: '月度收益', icon: 'calendar_view_month', w: 6, h: 10, minW: 4, minH: 7 }
// COMMAND_PANELS 建议: MRET: 'vbtmonthly'
// 分类: 分析
// quote-bound —— vectorbt.pro 风格月度收益热力图（年 × 12 月网格，红涨绿跌 CN 配色）。
// 契约类型 VbtMonthlyRow 定义在 lib/vbt-data.ts，字段命名严格镜像 vbt.pro monthly returns 表。
// 数据来源：优先请求 lib/vbt-client.ts 的 fetchVbtBacktest()（服务契约 backtest 响应含 monthly 字段），
// 失败则回退 lib/vbt-data.ts 的 generateVbtMonthly() 演示数据，UI 不变。
// （集成者据此在 dashboard.tsx 注册表接线）

import { useEffect, useMemo, useState } from 'react'
import { type Quote } from '@/lib/market-data'
import { checkVbtHealth, dataSourceLabel, fetchVbtBacktest, type VbtDataFeed, type VbtDataSource } from '@/lib/vbt-client'
import { generateVbtMonthly, type VbtMonthlyRow } from '@/lib/vbt-data'
import { PanelShell } from '../panel-shell'
import styles from './vbt-monthly.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

const MONTH_LABELS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']

function fmtSignedPct(v: number): string {
  return (v >= 0 ? '+' : '') + v.toFixed(2) + '%'
}

// 语义恒定：涨(正)=--term-up / 跌(负)=--term-down。红还是绿由主题决定
// （globals.css 有 CN 主题 up=红、西式主题 up=绿），面板不做硬编码反接。
/** 涨跌配色：强度按幅度归一化。 */
function cellColor(value: number | null, maxAbs: number): string {
  if (value === null) return 'transparent'
  const extent = Math.max(maxAbs, 1e-6)
  const alpha = Math.min(1, Math.abs(value) / extent)
  const color = value >= 0 ? 'var(--term-up)' : 'var(--term-down)'
  return `color-mix(in srgb, ${color} ${Math.round(15 + alpha * 70)}%, var(--md-sys-color-surface-container-low))`
}

function yearTotal(months: (number | null)[]): number | null {
  const known = months.filter((m): m is number => m !== null)
  if (!known.length) return null
  // 复利累计，贴近 vbt.pro 年度收益口径
  let acc = 1
  for (const m of known) acc *= 1 + m / 100
  return (acc - 1) * 100
}

export function VbtMonthlyPanel({ quote, onClose }: { quote: Quote; onClose?: () => void }) {
  const fixtureRows = useMemo(() => generateVbtMonthly(quote.symbol), [quote.symbol])

  const [rows, setRows] = useState<VbtMonthlyRow[]>(fixtureRows)
  const [source, setSource] = useState<VbtDataSource>('fixture')
  const [dataSource, setDataSource] = useState<VbtDataFeed | undefined>(undefined)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    const localFixture = generateVbtMonthly(quote.symbol)
    setRows(localFixture)
    setSource('fixture')
    setDataSource(undefined)
    setLoading(true)

    ;(async () => {
      try {
        const healthy = await checkVbtHealth()
        if (!healthy) throw new Error('vbt.pro 服务不可用')
        const res = await fetchVbtBacktest(quote.symbol)
        if (cancelled) return
        if (!res.monthly || !res.monthly.length) throw new Error('monthly 字段为空')
        setRows(res.monthly)
        setSource('vbt')
        setDataSource(res.data_source)
      } catch {
        if (cancelled) return
        setRows(localFixture)
        setSource('fixture')
        setDataSource(undefined)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [quote.symbol])

  const maxAbs = useMemo(() => {
    let m = 0
    for (const row of rows) for (const v of row.months) if (v !== null) m = Math.max(m, Math.abs(v))
    return m || 1
  }, [rows])

  return (
    <PanelShell
      icon="calendar_view_month"
      title={`月度收益 · ${quote.symbol}`}
      hint="vbt.pro 月度收益热力图"
      onClose={onClose}
      bodyClassName={styles.body}
      headerExtra={
        <>
          <span
            className={`${styles.sourceBadge} ${source === 'vbt' ? styles.sourceLive : styles.sourceFixture} md-typescale-label-small no-drag`}
          >
            {source === 'vbt' ? `引擎 vbt.pro${dataSourceLabel(dataSource) ? ` · ${dataSourceLabel(dataSource)}` : ''}` : '演示数据'}
          </span>
          {loading && (
            <span className={`${styles.loadingHint} md-typescale-label-small no-drag`}>加载中…</span>
          )}
        </>
      }
    >
      <div className={styles.tableWrap}>
        <div className={styles.grid}>
          <div className={styles.headRow}>
            <div className={`${styles.yearHead} md-typescale-label-small`}>年份</div>
            {MONTH_LABELS.map((m) => (
              <div key={m} className={`${styles.monthHead} md-typescale-label-small`}>
                {m}
              </div>
            ))}
            <div className={`${styles.totalHead} md-typescale-label-small`}>年度</div>
          </div>
          {rows.map((row: VbtMonthlyRow) => {
            const total = yearTotal(row.months)
            return (
              <div className={styles.dataRow} key={row.year}>
                <div className={`${styles.yearCell} md-typescale-label-medium`}>{row.year}</div>
                {row.months.map((v: number | null, i: number) => (
                  <div
                    key={i}
                    className={styles.monthCell}
                    style={{ background: cellColor(v, maxAbs) }}
                    title={v === null ? '未来月份' : `${row.year}-${String(i + 1).padStart(2, '0')} ${fmtSignedPct(v)}`}
                  >
                    <span className="md-typescale-body-small">{v === null ? '' : fmtSignedPct(v)}</span>
                  </div>
                ))}
                <div
                  className={`${styles.totalCell} md-typescale-label-medium ${
                    total === null ? '' : total >= 0 ? styles.totalUp : styles.totalDown
                  }`}
                >
                  {total === null ? '—' : fmtSignedPct(total)}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const VBT_MONTHLY_SPEC: PanelSpec<'vbtmonthly'> = {
  type: 'vbtmonthly',
  component: VbtMonthlyPanel,
  meta: {
    label: '月度收益',
    icon: 'calendar_view_month',
    w: 6,
    h: 10,
    minW: 4,
    minH: 7,
    lane: { tier: 'HYBRID', transport: 'worker-job', mode: 'LIVE' },
  },
  commands: ['MRET'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
