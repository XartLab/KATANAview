'use client'

// LabSurface —— Desk/Lab 顶层切换的第二个 surface：Strategy Builder Board
// 策略选项来自 vbt-service registry，不在前端维护固定列表。
import { useEffect, useState } from 'react'
import { ALL_QUOTES } from '@/lib/market-data'
import { fetchVbtStrategies, type VbtStrategy } from '@/lib/vbt-client'
import { VbtTearsheetPanel } from './panels/vbt-tearsheet'
import { EvidenceCompactPanel } from './panels/evidence-compact'

export type LabConfig = {
  symbol: string
  strategy: string
  runId?: string
}

export function LabSurface({
  labConfig,
  onChangeConfig,
}: {
  labConfig: LabConfig
  onChangeConfig: (next: LabConfig) => void
}) {
  const [strategies, setStrategies] = useState<VbtStrategy[]>([])
  const [registryError, setRegistryError] = useState('')

  useEffect(() => {
    fetchVbtStrategies()
      .then((items) => {
        setStrategies(items)
        if (items.length > 0 && !items.some((item) => item.id === labConfig.strategy)) {
          onChangeConfig({ ...labConfig, strategy: items[0].id })
        }
      })
      .catch((error: unknown) => setRegistryError(error instanceof Error ? error.message : 'registry 不可用'))
  }, [labConfig, onChangeConfig])

  const quote = ALL_QUOTES.find((q) => q.symbol === labConfig.symbol) ?? ALL_QUOTES[0]
  const selectedStrategy = strategies.find((item) => item.id === labConfig.strategy)

  return (
    <div className="kd-lab-surface">
      <div className="kd-lab-header md-typescale-title-medium">
        LAB · Strategy Builder Board
        <a className="kd-lab-manage-link" href="/lab/manage">管理因子与策略</a>
      </div>
      <div className="kd-lab-grid">
        <section className="kd-lab-config-card" aria-label="策略配置">
          <div className="kd-lab-field">
            <label className="md-typescale-label-small" htmlFor="lab-symbol-select">品种</label>
            <select id="lab-symbol-select" className="kd-lab-select no-drag" value={labConfig.symbol} onChange={(e) => onChangeConfig({ ...labConfig, symbol: e.target.value })}>
              {ALL_QUOTES.map((q) => <option key={q.symbol} value={q.symbol}>{q.symbol} {q.name}</option>)}
            </select>
          </div>
          <div className="kd-lab-field">
            <label className="md-typescale-label-small" htmlFor="lab-strategy-select">策略</label>
            <select id="lab-strategy-select" className="kd-lab-select no-drag" value={labConfig.strategy} onChange={(e) => onChangeConfig({ ...labConfig, strategy: e.target.value })}>
              {strategies.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.id} v{item.version}</option>)}
            </select>
            {registryError && <span className="md-typescale-label-small">{registryError}</span>}
          </div>
          <div className="kd-lab-field">
            <span className="md-typescale-label-small">版本与来源</span>
            <div className="kd-lab-params-stub md-typescale-body-small">
              {selectedStrategy ? `${selectedStrategy.provenance} · v${selectedStrategy.version} · ${selectedStrategy.status}` : '同步策略 registry…'}
            </div>
          </div>
          <a className="kd-lab-run-btn no-drag md-typescale-label-large" href="/lab/manage">编辑策略组合</a>
        </section>
        <section className="kd-lab-center" aria-label="资金曲线"><VbtTearsheetPanel quote={quote} strategy={labConfig.strategy} /></section>
        <section className="kd-lab-right" aria-label="Run Evidence"><EvidenceCompactPanel runId={labConfig.runId} /></section>
      </div>
    </div>
  )
}
