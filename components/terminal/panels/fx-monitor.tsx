'use client'

// PanelType: 'fx'
// PANEL_META: { label: '外汇监控', icon: 'currency_exchange', w: 5, h: 10, minW: 4, minH: 7 }
// command: 'FX'
// category: 行情
// Symbol-free — cross rates matrix + central bank policy table.

import { useMemo, useState } from 'react'
import {
  FX_CURRENCIES,
  generateCentralBanks,
  generateFxMatrix,
  type CentralBank,
} from '@/lib/quant-data'
import { PanelShell } from '../panel-shell'
import styles from './fx-monitor.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

type TabKey = 'cross' | 'banks'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'cross', label: '交叉汇率' },
  { key: 'banks', label: '央行' },
]

function rateFmt(v: number): string {
  if (v >= 100) return v.toFixed(2)
  if (v >= 10) return v.toFixed(3)
  return v.toFixed(4)
}

export function FxMonitorPanel({ onClose }: { onClose?: () => void }) {
  const [tab, setTab] = useState<TabKey>('cross')
  const [selected, setSelected] = useState<string | null>(null)
  const matrix = useMemo(() => generateFxMatrix(), [])
  const banks = useMemo<CentralBank[]>(() => generateCentralBanks(), [])

  return (
    <PanelShell
      icon="currency_exchange"
      title="外汇监控"
      hint={selected ?? '主要货币对'}
      status="SYNTHETIC FIXTURE"
      onClose={onClose}
      bodyClassName={styles.body}
    >
      <div className="screener-filters no-drag">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`chip-btn md-typescale-label-medium ${tab === t.key ? 'chip-active' : ''}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'cross' && (
        <div className={styles.scroll}>
          <table className={`data-table ${styles.matrixTable}`}>
            <thead>
              <tr className="md-typescale-label-small">
                <th scope="col">基准</th>
                {FX_CURRENCIES.map((c) => (
                  <th key={c} scope="col" className="num">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {FX_CURRENCIES.map((base, i) => (
                <tr key={base}>
                  <th scope="row" className="md-typescale-label-medium">
                    {base}
                  </th>
                  {FX_CURRENCIES.map((quote, j) => {
                    const diagonal = i === j
                    const pair = `${base}/${quote}`
                    const value = matrix[i][j]
                    return (
                      <td key={pair} className="num">
                        <button
                          type="button"
                          disabled={diagonal}
                          className={`${styles.rateCell} ${diagonal ? styles.rateCellDiag : ''} ${
                            selected === pair ? styles.rateCellActive : ''
                          } md-typescale-body-small`}
                          onClick={() => setSelected(pair)}
                        >
                          {diagonal ? '1.0000' : rateFmt(value)}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'banks' && (
        <div className={styles.scroll}>
          <table className="data-table">
            <thead>
              <tr className="md-typescale-label-small">
                <th scope="col">央行</th>
                <th scope="col" className="num">利率</th>
                <th scope="col">最近行动</th>
                <th scope="col">下次议息</th>
              </tr>
            </thead>
            <tbody>
              {banks.map((b) => (
                <tr key={b.bank}>
                  <td>
                    <span className="cell-symbol md-typescale-label-medium">{b.bank}</span>
                    <span className="cell-name md-typescale-body-small">{b.currency}</span>
                  </td>
                  <td className="num md-typescale-body-small">{b.rate.toFixed(2)}%</td>
                  <td className="md-typescale-body-small">
                    {b.lastAction}
                    {b.lastChangeBps !== 0 && (
                      <span className={`${styles.bpsTag} ${b.lastChangeBps > 0 ? 'value-up' : 'value-down'}`}>
                        {b.lastChangeBps > 0 ? '+' : ''}
                        {b.lastChangeBps}bp
                      </span>
                    )}
                  </td>
                  <td className="md-typescale-body-small">
                    <span className={b.daysUntil <= 7 ? 'value-down' : ''}>{b.nextMeeting}</span>
                    <span className="cell-name">{b.daysUntil}天后</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const FX_MONITOR_SPEC: PanelSpec<'fx'> = {
  type: 'fx',
  component: FxMonitorPanel,
  meta: {
    label: '外汇监控',
    icon: 'currency_exchange',
    w: 5,
    h: 10,
    minW: 4,
    minH: 7,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['FX'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
