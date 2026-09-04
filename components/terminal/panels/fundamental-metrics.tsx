'use client'

/**
 * 基本面指标面板（移植自 OpenTerminalUI: FundamentalMetricsPanel + ScoreCard）
 *
 * PanelType: 'fundmetrics'
 * PANEL_META 建议: fundmetrics: { label: '基本面', icon: 'analytics', w: 4, h: 10, minW: 3, minH: 6 }
 * COMMAND_PANELS 建议: RATIO: 'fundmetrics'
 * 分类: 分析
 * （集成者据此在 dashboard.tsx 注册表接线）
 */

import { useMemo } from 'react'
import { type Quote } from '@/lib/market-data'
import {
  generateFundamentalMetrics,
  type FundamentalRatios,
} from '@/lib/fundamentals-data'
import { PanelShell } from '../panel-shell'
import styles from './fundamental-metrics.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

// 评分 → 颜色（CN 约定：优 = 涨色红，差 = 跌色绿）
function scoreColor(score: number): string {
  if (score >= 70) return 'var(--term-up)'
  if (score >= 45) return 'var(--term-series-accent, var(--md-sys-color-primary))'
  return 'var(--term-down)'
}

function scoreBand(score: number): string {
  if (score >= 80) return '优秀'
  if (score >= 60) return '良好'
  if (score >= 45) return '中等'
  return '偏弱'
}

type RatioItem = {
  label: string
  value: string
  signed?: number // 有符号数值 → value-up / value-down
}

function buildRatioItems(r: FundamentalRatios): RatioItem[] {
  return [
    { label: '市盈率 P/E', value: r.pe.toFixed(1) },
    { label: '市净率 P/B', value: r.pb.toFixed(2) },
    { label: 'ROE', value: `${r.roe.toFixed(1)}%` },
    { label: 'ROA', value: `${r.roa.toFixed(1)}%` },
    { label: '毛利率', value: `${r.grossMargin.toFixed(1)}%` },
    { label: '净利率', value: `${r.netMargin.toFixed(1)}%` },
    { label: '资产负债率', value: `${r.debtRatio.toFixed(1)}%` },
    { label: '流动比率', value: r.currentRatio.toFixed(2) },
    { label: '速动比率', value: r.quickRatio.toFixed(2) },
    { label: '股息率', value: `${r.dividendYield.toFixed(2)}%` },
    { label: '营收 CAGR 3Y', value: `${r.revenueCagr3y >= 0 ? '+' : ''}${r.revenueCagr3y.toFixed(1)}%`, signed: r.revenueCagr3y },
    { label: '净利 CAGR 3Y', value: `${r.profitCagr3y >= 0 ? '+' : ''}${r.profitCagr3y.toFixed(1)}%`, signed: r.profitCagr3y },
  ]
}

export function FundamentalMetricsPanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const data = useMemo(() => generateFundamentalMetrics(quote.symbol), [quote.symbol])
  const ratioItems = useMemo(() => buildRatioItems(data.ratios), [data.ratios])

  return (
    <PanelShell
      icon="analytics"
      title={`基本面 · ${quote.symbol}`}
      hint={quote.name}
      status="SYNTHETIC FIXTURE"
      onClose={onClose}
    >
      <div className={styles.body}>
        {/* 综合评分 + 分项评分（ScoreCard 移植） */}
        <div className={styles.scoreRow}>
          <div
            className={styles.gauge}
            style={{
              background: `conic-gradient(${scoreColor(data.overallScore)} ${data.overallScore * 3.6}deg, var(--md-sys-color-surface-variant) 0deg)`,
            }}
          >
            <div className={styles.gaugeInner}>
              <span className="md-typescale-headline-small">{data.overallScore}</span>
              <span className="md-typescale-label-small">{scoreBand(data.overallScore)}</span>
            </div>
          </div>
          <div className={styles.scoreList}>
            {data.scores.map((s) => (
              <div key={s.label} className={styles.scoreItem}>
                <span className={`${styles.scoreLabel} md-typescale-label-small`}>{s.label}</span>
                <div className={styles.scoreBarTrack}>
                  <div
                    className={styles.scoreBarFill}
                    style={{ width: `${s.score}%`, background: scoreColor(s.score) }}
                  />
                </div>
                <span
                  className={`${styles.scoreValue} md-typescale-label-medium`}
                  style={{ color: scoreColor(s.score) }}
                >
                  {s.score}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* 估值 / 盈利 / 偿债 比率网格 */}
        <div className={styles.ratioGrid}>
          {ratioItems.map((item) => (
            <div key={item.label} className={styles.ratioCard}>
              <span className={`${styles.ratioLabel} md-typescale-label-small`}>{item.label}</span>
              <span
                className={`md-typescale-title-small ${
                  item.signed == null ? '' : item.signed >= 0 ? 'value-up' : 'value-down'
                }`}
              >
                {item.value}
              </span>
            </div>
          ))}
        </div>

        <p className={`${styles.footnote} md-typescale-label-small`}>
          综合评分基于盈利、成长、安全、估值与现金流五维加权。模拟数据，仅供演示。
        </p>
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const FUNDAMENTAL_METRICS_SPEC: PanelSpec<'fundmetrics'> = {
  type: 'fundmetrics',
  component: FundamentalMetricsPanel,
  meta: {
    label: '基本面',
    icon: 'analytics',
    w: 4,
    h: 10,
    minW: 3,
    minH: 7,
    lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' },
  },
  commands: ['RATIO'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
