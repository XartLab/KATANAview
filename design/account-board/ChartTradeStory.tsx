// SPDX-License-Identifier: AGPL-3.0-only
import { OrderLayerStory } from '../../e2e/harness/workbench/order-layer-story'
import '../../src/styles/panel.css'
import '../../e2e/harness/workbench/workbench.css'

// 沿用组件工作台的生产订单层、模拟行情和本地应答。白板只提供舞台，不接账户或执行客户端。
export function ChartTradeStory() {
  return (
    <div className="kc-wb-stage" style={{ minHeight: 0, overflow: 'auto' }}>
      <OrderLayerStory />
    </div>
  )
}
