// SPDX-License-Identifier: AGPL-3.0-only
import { sourceText } from './external-widget-model'

/** 外部小组件的面板头：常驻写来源（决策记录 0040），右边写当前的小组件名。连得上连不上都在。 */
export function WidgetSourceBar({ name }: { name: string }) {
  return (
    <div className="kc-xwidget-head">
      {/* TradingView 嵌入代码带一个回它官网的署名链接，放在常驻的来源行上。 */}
      <a className="kc-xwidget-source" href="https://www.tradingview.com/" target="_blank" rel="noopener nofollow">
        {sourceText()}
      </a>
      <span className="kc-xwidget-name">{name}</span>
    </div>
  )
}
