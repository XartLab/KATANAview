'use client'

import { useMemo } from 'react'
import { fmtPct } from '@/lib/market-data'
import { generateHeatmap, heatColor } from '@/lib/terminal-data'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

export function HeatmapPanel({
  onSelect,
  onClose,
}: {
  onSelect: (s: string) => void
  onClose?: () => void
}) {
  const sectors = useMemo(() => generateHeatmap(), [])

  return (
    <PanelShell
      icon="grid_view"
      title="市场热力图 HMAP"
      hint="板块 · 涨跌"
      onClose={onClose}
      bodyClassName="heatmap-body"
    >
      <div className="heatmap-scroll">
        {sectors.map((sec) => (
          <div key={sec.name} className="heat-sector">
            <div className="heat-sector-name md-typescale-label-small">{sec.name}</div>
            <div className="heat-tiles">
              {sec.tiles.map((t) => (
                <button
                  key={t.symbol}
                  type="button"
                  className="heat-tile no-drag"
                  style={{
                    background: heatColor(t.changePct),
                    flexGrow: t.weight,
                  }}
                  onClick={() => onSelect(t.symbol)}
                  title={`${t.name} ${fmtPct(t.changePct)}`}
                >
                  <span className="heat-sym md-typescale-label-small">{t.symbol.replace(/\..+$/, '')}</span>
                  <span className="heat-pct md-typescale-label-small">{fmtPct(t.changePct)}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const HEATMAP_SPEC: PanelSpec<'heatmap'> = {
  type: 'heatmap',
  component: HeatmapPanel,
  meta: {
    label: '热力图',
    icon: 'grid_view',
    w: 4,
    h: 9,
    minW: 3,
    minH: 6,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['HMAP'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
