// SPDX-License-Identifier: AGPL-3.0-only
import type { CSSProperties } from 'react'
import type { HoverCardModel } from './hover-card'

// 悬停卡的内容（照 OpenMarket 的 Hover card，取值见 hover-card.ts）：指标名，各条线的名字与值（值用线在这一根的颜色），
// 指着的那条线加粗；卡的左边一道竖条是指着的那条线在这一根的颜色。

export function HoverCard({ model }: { model: HoverCardModel }) {
  return (
    <div
      className="kc-hover-card-body"
      style={model.accent ? ({ '--hover-accent': model.accent } as CSSProperties) : undefined}
    >
      <div className="kc-hover-card-title">{model.title}</div>
      {model.note ? (
        <p className="kc-hover-card-note">{model.note}</p>
      ) : (
        <dl className="kc-hover-card-rows">
          {model.rows.map((row) => (
            <div key={row.key} className={`kc-hover-card-row${row.focus ? ' is-focus' : ''}`}>
              <dt>{row.label}</dt>
              <dd style={{ color: row.color }}>{row.text}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
