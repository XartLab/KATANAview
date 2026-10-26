// SPDX-License-Identifier: AGPL-3.0-only
import type { DataRow, DataWindowModel } from './data-window'

// 数据窗口的读数部分：顶上那组（日期、开高低收、涨跌、量），再往下比较的品种与各指标一节一节。
// 停靠的数据窗口（DataWindow）和长按出来的浮动数据窗（FloatingDataWindow）共用这一份，两处写的字一模一样。

function Rows({ rows }: { rows: readonly DataRow[] }) {
  return (
    <dl className="kc-dw-rows">
      {rows.map((row) => (
        <div key={row.key} className="kc-dw-row">
          <dt>{row.label}</dt>
          <dd
            className={row.tone && `is-${row.tone}`}
            style={row.color ? { color: row.color } : undefined}
            title={row.title}
          >
            {row.text}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function DataWindowBody({ model }: { model: DataWindowModel }) {
  return (
    <div className="kc-dw-body">
      <Rows rows={model.rows} />
      {model.sections.map((section) => (
        <div
          key={section.id}
          className={`kc-dw-section${section.muted ? ' is-muted' : ''}`}
          role="group"
          aria-label={section.title}
        >
          <div className="kc-dw-section-title" style={section.color ? { color: section.color } : undefined}>
            {section.title}
          </div>
          {section.note ? <p className="kc-dw-note">{section.note}</p> : <Rows rows={section.rows} />}
        </div>
      ))}
    </div>
  )
}
