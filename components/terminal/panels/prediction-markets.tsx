'use client'

import type { ReactNode } from 'react'
import { fmtVolume } from '@/lib/market-data'
import type { PredictionMarket } from '@/lib/terminal-data'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

export function PredictionMarketsPanel({
  markets,
  onClose,
}: {
  markets: PredictionMarket[]
  onClose?: () => void
}): ReactNode {
  return (
    <PanelShell
      icon="casino"
      title="预测市场 PM"
      hint="Polymarket 风格"
      onClose={onClose}
      bodyClassName="pm-body"
    >
      <div className="pm-scroll">
        {markets.map((m) => {
          const yes = Math.round(m.yes)
          const no = 100 - yes
          return (
            <div key={m.id} className="pm-item">
              <div className="pm-question md-typescale-body-medium">
                {m.question}
              </div>
              <div className="pm-meta md-typescale-label-small">
                <span className="news-tag">{m.category}</span>
                <span>成交额 {fmtVolume(m.volume)}</span>
                <span>·</span>
                <span>截止 {m.endDate}</span>
              </div>
              <div className="pm-bar" aria-hidden="true">
                <span className="pm-bar-yes" style={{ width: `${yes}%` }} />
                <span className="pm-bar-no" style={{ width: `${no}%` }} />
              </div>
              <div className="pm-actions no-drag">
                <button type="button" className="pm-btn pm-yes md-typescale-label-medium">
                  买 YES · {yes}¢
                </button>
                <button type="button" className="pm-btn pm-no md-typescale-label-medium">
                  买 NO · {no}¢
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const PREDICTION_MARKETS_SPEC: PanelSpec<'prediction'> = {
  type: 'prediction',
  component: PredictionMarketsPanel,
  meta: {
    label: '预测市场',
    icon: 'casino',
    w: 3,
    h: 10,
    minW: 3,
    minH: 6,
    lane: { tier: 'SLOW', transport: 'local', mode: 'FIXTURE' },
  },
  commands: ['PM'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
