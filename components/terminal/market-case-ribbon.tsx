'use client'

// MarketCaseRibbon —— 行情条下方的细条：当前正在看的"案例/证据"上下文
// 单一事实来源：显式绑定的 MarketCase 优先，否则按当前选中标的兜底推导（见 lib/market-case.ts）。
// SOURCE 段跟随实时 kd-feed 状态（FIXTURE PLAYBACK / REPLAY / LIVE），与顶部 SourceStatusBar 同源，
// 不再用 marketCase.sourceMode 静态值——实盘态下必须显 LIVE，不能残留 FIXTURE PLAYBACK。

import { useEffect, useState } from 'react'
import type { MarketCase } from '@/lib/market-case'
import { getFeedStatus, subscribeFeedStatus } from '@/lib/kd-feed'

export function MarketCaseRibbon({ marketCase }: { marketCase: MarketCase }) {
  const [sourceMode, setSourceMode] = useState(() => getFeedStatus().mode)
  useEffect(() => subscribeFeedStatus((s) => setSourceMode(s.mode)), [])
  return (
    <div className="kd-case-ribbon" role="status" aria-label="市场案例上下文">
      <span className="kd-case-seg kd-case-name">
        <md-icon aria-hidden="true">flag</md-icon>
        CASE {marketCase.name}
      </span>
      <span className="kd-case-sep" aria-hidden="true">·</span>
      <span className="kd-case-seg">
        SYMBOL <b>{marketCase.symbol}</b> {marketCase.instrument}
      </span>
      <span className="kd-case-sep" aria-hidden="true">·</span>
      <span className="kd-case-seg">VENUE {marketCase.venue}</span>
      <span className="kd-case-sep" aria-hidden="true">·</span>
      <span className="kd-case-seg">RANGE {marketCase.range}</span>
      <span className="kd-case-sep" aria-hidden="true">·</span>
      <span className="kd-case-seg">SOURCE {sourceMode}</span>
      <span className="kd-case-sep" aria-hidden="true">·</span>
      <span className="kd-case-seg kd-case-evidence">EVIDENCE {marketCase.evidenceId}</span>
    </div>
  )
}
