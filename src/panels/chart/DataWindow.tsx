// SPDX-License-Identifier: AGPL-3.0-only
import { X } from 'lucide-react'
import type { PanelContext } from '../kit/types'
import { IconButton } from '../../ui/IconButton'
import { dataWindowModel } from './data-window'
import { DataWindowBody } from './DataWindowBody'
import type { LegendValues } from './LiveChart'
import { set } from './shared'

// 数据窗口：停靠在图右侧的一栏读数，开关是图表的设置 showDataWindow（工具条、右键菜单、设置里都能改）。
// 取值与排版在 data-window.ts，这里只管画；不放样本数，没连接时每一项是「—」。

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
      <DataWindowBody model={model} />
    </div>
  )
}
