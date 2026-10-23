// SPDX-License-Identifier: AGPL-3.0-only
import { venueById } from '@katanaview/market'
import { ChevronDown, FlaskConical } from 'lucide-react'
import { useId, useState } from 'react'
import type { SourceCardView } from '../connections/connection-view'
import { Button } from '../ui/Button'
import { Led } from '../ui/Led'
import { VenueLogo } from '../ui/VenueLogo'

// 连接窗里的一张卡（行情数据源；交易账户有了种类也用它）：logo、名字、一行状态、一个主操作；说明、范围这些细节收在「详情」里。
// 照 TradingView 交易面板里券商的图标卡（2026-10-18 读）；交互是 ATAS Connections 的「连接 / 断开」。

export function ConnectionCard({ view, onToggle }: { view: SourceCardView; onToggle: () => void }) {
  const [open, setOpen] = useState(false)
  const detailId = useId()
  // 卡片上的标识取这一组里的第一个交易所；整组的名字在「详情」的「交易所」一行。
  const venue = venueById(view.venues[0] ?? '')
  return (
    <li className={`kc-conn-card${view.on ? ' is-on' : ''}`} aria-label={view.name}>
      <div className="kc-conn-card-main">
        {venue?.id === 'sim' ? (
          <span className="kc-venue-mark kc-conn-mark" aria-hidden="true">
            <FlaskConical />
          </span>
        ) : venue ? (
          <VenueLogo venue={venue} size={32} />
        ) : (
          <span className="kc-venue-mark kc-conn-mark" aria-hidden="true">
            {view.name.slice(0, 1)}
          </span>
        )}
        <span className="kc-conn-card-name">
          <b>{view.name}</b>
          <span className="kc-conn-status" data-tone={view.tone}>
            <Led state={view.tone} label={view.status} />
            <span>{view.status}</span>
          </span>
        </span>
      </div>
      <div className="kc-conn-card-foot">
        <button
          type="button"
          className="kc-conn-more"
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen(!open)}
        >
          详情
          <ChevronDown className={open ? 'is-open' : undefined} aria-hidden="true" />
        </button>
        {/* 开关：名字固定成数据源名，开 / 关只在 aria-checked 上（原来名字在「连接 / 断开」之间变，读成「断开，已选中」）。
            照 WAI-ARIA APG 的 Switch 模式，2026-10-22 读。 */}
        <Button size="sm" role="switch" aria-checked={view.on} aria-label={view.name} onClick={onToggle}>
          {view.action}
        </Button>
      </div>
      {open && (
        <dl className="kc-conn-facts" id={detailId}>
          {view.facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  )
}
