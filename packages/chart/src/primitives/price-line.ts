// 价格线（照 lightweight-charts 的 createPriceLine）：委托、持仓、告警这类横线。基于可画层：线画在中层，标签进价格轴跟其他标签一起让位；
// 给了 id 的线在上下 4px 内能命中（悬停变手形，单击事件的 hovered 是这个 id），以后拖动改价从这里接。

import type { ChartPrimitive, PrimitiveHost } from './primitive'
import { strokeRow } from '../render/canvas'
import type { LineStyle } from '../model/types'

/** title：写在价格前面的名字；pane：画在哪一格（默认主图）。 */
export type PriceLineOptions = { price: number; color: string; lineWidth: number; lineStyle: LineStyle; lineVisible: boolean; axisLabelVisible: boolean; title: string; pane: string; id: string | null }
export type PriceLineInput = Partial<PriceLineOptions> & Pick<PriceLineOptions, 'price' | 'color'>
export type PriceLine = { applyOptions(patch: Partial<PriceLineOptions>): void; options(): PriceLineOptions; remove(): void }

const DEFAULTS = { lineWidth: 1, lineStyle: 'dashed', lineVisible: true, axisLabelVisible: true, title: '', pane: 'main', id: null } as const
const HIT_PX = 4

export function priceLine(input: PriceLineInput) {
  let options: PriceLineOptions = { ...DEFAULTS, ...input }
  let host: PrimitiveHost | null = null
  /** 上次画到的 y（窗格内 CSS 像素），命中测试用。 */
  let drawnAt: number | null = null
  const primitive: ChartPrimitive = {
    get pane() { return options.pane },
    draw(scope) {
      drawnAt = scope.y(options.price)
      if (options.lineVisible) strokeRow(scope.ctx, scope.dpr, scope.width, drawnAt, options.color, options.lineWidth, options.lineStyle)
    },
    axisLabels: (scope) => options.axisLabelVisible ? [{ price: options.price, text: scope.format(options.price), title: options.title || undefined, background: options.color }] : [],
    hitTest: (_x, y) => options.id !== null && options.lineVisible && drawnAt !== null && Math.abs(y - drawnAt) <= HIT_PX ? { id: options.id, cursor: 'pointer' } : null,
    attached(next) { host = next },
    detached() { host = null },
  }
  return {
    primitive,
    options: () => ({ ...options }),
    applyOptions(patch: Partial<PriceLineOptions>) { options = { ...options, ...patch }; host?.requestUpdate() },
  }
}
