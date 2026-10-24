// SPDX-License-Identifier: AGPL-3.0-only
import type { DataWindowModel } from './data-window'
import { DataWindowBody } from './DataWindowBody'

// 浮动数据窗的内容：照 TradingView 的 Floating data window，在图上按住左键时出现在光标下方，写的是数据窗口那一套
// （十字线那一根的日期、开高低收、涨跌、量，比较的品种与各指标的值）。跟停靠的数据窗口共用 DataWindowBody，字一模一样。

export function FloatingDataWindow({ model, code }: { model: DataWindowModel; code: string | null }) {
  return (
    <>
      {code && <div className="kc-fdw-title">{code}</div>}
      <DataWindowBody model={model} />
    </>
  )
}
