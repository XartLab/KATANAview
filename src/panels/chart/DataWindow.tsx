// SPDX-License-Identifier: AGPL-3.0-only
import { X } from 'lucide-react'
import type { PanelContext } from '../kit/types'
import { IconButton } from '../../ui/IconButton'
import { dataWindowModel, type DataRow } from './data-window'
import type { LegendValues } from './LiveChart'
import { set } from './shared'

// 数据窗口：停靠在图右侧的一栏读数，开关是图表的设置 showDataWindow（工具条、右键菜单、设置里都能改）。
// 取值与排版在 data-window.ts，这里只管画；不放样本数，没连接时每一项是「—」。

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

export function DataWindow({
  ctx,
  values,
  live,
  compares,
}: {
  ctx: PanelContext
  values: LegendValues | null
  live: boolean
  compares: { colors: ReadonlyMap<string, string>; notes: ReadonlyMap<string, string> }
}) {
  const { settings, instance } = ctx
  const model = dataWindowModel({
    values,
    live,
    layers: instance.config.layers,
    showVolume: settings.showVolume === true,
    hideIndicators: settings.hideIndicators === true,
    compares,
  })
  return (
    <div className="kc-data-window" role="group" aria-label="数据窗口">
      <div className="kc-dw-head">
        <span className="kc-dw-title">数据窗口</span>
        {model.latest && <span className="kc-dw-tag">最新</span>}
        <IconButton label="关闭数据窗口" onClick={() => set(ctx, 'showDataWindow', false)}>
          <X />
        </IconButton>
      </div>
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
    </div>
  )
}
