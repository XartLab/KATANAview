'use client'

// PanelType: 'correlation'
// PANEL_META: { label: '相关性', icon: 'grid_4x4', w: 5, h: 10, minW: 4, minH: 6 }
// command: 'CORR'
// category: 分析
// Symbol-free — NxN matrix over INITIAL_QUOTES symbols.

import { useMemo, useState } from 'react'
import { INITIAL_QUOTES } from '@/lib/market-data'
import { generateCorrelationMatrix } from '@/lib/quant-data'
import { PanelShell } from '../panel-shell'
import styles from './correlation.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

function cellTone(v: number): string {
  const alpha = Math.min(0.85, Math.max(0.12, Math.abs(v)))
  const pct = Math.round(alpha * 100)
  return v >= 0
    ? `color-mix(in srgb, var(--term-up) ${pct}%, transparent)`
    : `color-mix(in srgb, var(--term-down) ${pct}%, transparent)`
}

export function CorrelationPanel({ onClose }: { onClose?: () => void }) {
  const symbols = useMemo(() => INITIAL_QUOTES.map((q) => q.symbol), [])
  const matrix = useMemo(() => generateCorrelationMatrix(symbols), [symbols])
  const [hover, setHover] = useState<{ row: string; col: string; value: number } | null>(null)

  return (
    <PanelShell
      icon="grid_4x4"
      title="相关性矩阵"
      hint={hover ? `${hover.row} × ${hover.col} = ${hover.value.toFixed(2)}` : `${symbols.length} 标的 · 滚动相关性`}
      onClose={onClose}
      bodyClassName={styles.body}
    >
      <div className={styles.scroll}>
        <div
          className={styles.grid}
          style={{ gridTemplateColumns: `72px repeat(${symbols.length}, minmax(56px, 1fr))` }}
        >
          <div />
          {symbols.map((s: string) => (
            <div key={`h-${s}`} className={`${styles.headCell} md-typescale-label-small`}>
              {s}
            </div>
          ))}
          {symbols.map((rowSym: string, i: number) => (
            <div key={`row-${rowSym}`} className={styles.rowGroup}>
              <div className={`${styles.rowHead} md-typescale-label-small`}>{rowSym}</div>
              {symbols.map((colSym: string, j: number) => {
                const value = matrix[i][j]
                return (
                  <div
                    key={`${rowSym}-${colSym}`}
                    className={`${styles.cell} md-typescale-body-small`}
                    style={{ background: cellTone(value) }}
                    onMouseEnter={() => setHover({ row: rowSym, col: colSym, value })}
                    onMouseLeave={() => setHover(null)}
                    title={`${rowSym} × ${colSym}: ${value.toFixed(3)}`}
                  >
                    {value.toFixed(2)}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const CORRELATION_SPEC: PanelSpec<'correlation'> = {
  type: 'correlation',
  component: CorrelationPanel,
  meta: {
    label: '相关性',
    icon: 'grid_4x4',
    w: 5,
    h: 10,
    minW: 4,
    minH: 7,
    lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' },
  },
  commands: ['CORR'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
