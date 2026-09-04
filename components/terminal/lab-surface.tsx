'use client'

// LabSurface —— Desk/Lab 顶层切换的第二个 surface：Strategy Builder Board
// 渲染时机：terminal.tsx 中 surface === 'lab' 时取代 Dashboard。
// 无需 RGL —— 简单 CSS grid 三栏页面：左配置卡 / 中 VbtTearsheetPanel / 右 EvidenceCompactPanel。

import type { ChangeEvent } from 'react'
import { ALL_QUOTES } from '@/lib/market-data'
import { VbtTearsheetPanel } from './panels/vbt-tearsheet'
import { EvidenceCompactPanel } from './panels/evidence-compact'

export type LabConfig = {
  symbol: string
  strategy: string
  runId?: string
}

const STRATEGY_OPTIONS: { id: string; label: string }[] = [
  { id: 'ma_cross', label: '双均线 ma_cross' },
  { id: 'rsi_reversion', label: 'RSI 反转 rsi_reversion' },
  { id: 'bbands_breakout', label: '布林突破 bbands_breakout' },
]

// 策略 id → 中文短名（不含英文 id 后缀），供 VbtTearsheetPanel 的 hint 复用，
// 确保 LAB 配置卡与回测统计面板对同一策略展示一致的中文标签。
export const STRATEGY_SHORT_LABELS: Record<string, string> = {
  ma_cross: '双均线',
  rsi_reversion: 'RSI 反转',
  bbands_breakout: '布林突破',
}

export function LabSurface({
  labConfig,
  onChangeConfig,
}: {
  labConfig: LabConfig
  onChangeConfig: (next: LabConfig) => void
}) {
  const quote =
    ALL_QUOTES.find((q) => q.symbol === labConfig.symbol) ?? ALL_QUOTES[0]

  return (
    <div className="kd-lab-surface">
      <div className="kd-lab-header md-typescale-title-medium">
        LAB · Strategy Builder Board
      </div>
      <div className="kd-lab-grid">
        <section className="kd-lab-config-card" aria-label="策略配置">
          <div className="kd-lab-field">
            <label className="md-typescale-label-small" htmlFor="lab-symbol-select">
              品种
            </label>
            <select
              id="lab-symbol-select"
              className="kd-lab-select no-drag"
              value={labConfig.symbol}
              onChange={(e: ChangeEvent<HTMLSelectElement>) => onChangeConfig({ ...labConfig, symbol: e.currentTarget.value })}
            >
              {ALL_QUOTES.map((q) => (
                <option key={q.symbol} value={q.symbol}>
                  {q.symbol} {q.name}
                </option>
              ))}
            </select>
          </div>
          <div className="kd-lab-field">
            <label className="md-typescale-label-small" htmlFor="lab-strategy-select">
              策略
            </label>
            <select
              id="lab-strategy-select"
              className="kd-lab-select no-drag"
              value={labConfig.strategy}
              onChange={(e: ChangeEvent<HTMLSelectElement>) => onChangeConfig({ ...labConfig, strategy: e.currentTarget.value })}
            >
              {STRATEGY_OPTIONS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div className="kd-lab-field">
            <span className="md-typescale-label-small">参数</span>
            <div className="kd-lab-params-stub md-typescale-body-small">
              使用策略默认参数（演示）
            </div>
          </div>
          <button type="button" className="kd-lab-run-btn no-drag md-typescale-label-large">
            运行(演示)
          </button>
        </section>
        <section className="kd-lab-center" aria-label="资金曲线">
          <VbtTearsheetPanel quote={quote} strategy={labConfig.strategy} />
        </section>
        <section className="kd-lab-right" aria-label="Run Evidence">
          <EvidenceCompactPanel runId={labConfig.runId} />
        </section>
      </div>
    </div>
  )
}
