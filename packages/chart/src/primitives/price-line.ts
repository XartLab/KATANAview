// 价格线（照 lightweight-charts 的 createPriceLine）：委托、持仓、告警这类横线。基于可画层：线画在中层，标签进价格轴跟其他标签一起让位；
// 给了 id 的线在上下 4px 内能命中（悬停变手形，单击事件的 hovered 是这个 id）。开了 draggable 的线能上下拖着改价
// （照 TradingView 的委托线、告警线：拖的时候线和价格标签跟着走，价格按图的精度取整；松手才算数，Esc 放回原处），
// 拖动的每一步经 subscribeDrag 告诉宿主，宿主在 end 时把新价存下来。

import type { ChartPrimitive, PrimitiveHost } from './primitive'
import { strokeRow } from '../render/canvas'
import type { LineStyle } from '../model/types'

/** title：写在价格前面的名字；pane：画在哪一格（默认主图）；draggable：能拖着改价（要给 id）。 */
export type PriceLineOptions = {
  price: number
  color: string
  lineWidth: number
  lineStyle: LineStyle
  lineVisible: boolean
  axisLabelVisible: boolean
  title: string
  pane: string
  id: string | null
  draggable: boolean
}
export type PriceLineInput = Partial<PriceLineOptions> & Pick<PriceLineOptions, 'price' | 'color'>
/** 拖动的一步：start 按住挪动的第一下，move 每一步，end 松手（price 是新价），cancel 放回原处（price 是原来的价）。 */
export type PriceLineDragEvent = { phase: 'start' | 'move' | 'end' | 'cancel'; price: number }
export type PriceLine = {
  applyOptions(patch: Partial<PriceLineOptions>): void
  options(): PriceLineOptions
  /** 拖动这条线的每一步；返回退订函数。 */
  subscribeDrag(listener: (event: PriceLineDragEvent) => void): () => void
  remove(): void
}

const DEFAULTS = {
  lineWidth: 1,
  lineStyle: 'dashed',
  lineVisible: true,
  axisLabelVisible: true,
  title: '',
  pane: 'main',
  id: null,
  draggable: false,
} as const
const HIT_PX = 4

export function priceLine(input: PriceLineInput) {
  let options: PriceLineOptions = { ...DEFAULTS, ...input }
  let host: PrimitiveHost | null = null
  /** 上次画到的 y（窗格内 CSS 像素），命中测试用；y → 价格与价格精度，拖动用。 */
  let drawnAt: number | null = null
  let priceAt: ((y: number) => number) | null = null
  let precision = 2
  const listeners = new Set<(event: PriceLineDragEvent) => void>()
  const emit = (event: PriceLineDragEvent) => {
    for (const listener of listeners) listener(event)
  }
  /** 拖动开始时的价，取消时放回去。 */
  let origin: number | null = null
  const drag = {
    move(_x: number, y: number) {
      if (!priceAt) return
      if (origin === null) {
        origin = options.price
        emit({ phase: 'start', price: options.price })
      }
      const price = Number(priceAt(y).toFixed(precision))
      if (!(price > 0) || price === options.price) return
      options = { ...options, price }
      host?.requestUpdate()
      emit({ phase: 'move', price })
    },
    end() {
      if (origin === null) return
      origin = null
      emit({ phase: 'end', price: options.price })
    },
    cancel() {
      if (origin === null) return
      options = { ...options, price: origin }
      origin = null
      host?.requestUpdate()
      emit({ phase: 'cancel', price: options.price })
    },
  }
  const primitive: ChartPrimitive = {
    get pane() {
      return options.pane
    },
    draw(scope) {
      drawnAt = scope.y(options.price)
      priceAt = scope.priceAt
      precision = scope.precision
      if (options.lineVisible)
        strokeRow(scope.ctx, scope.dpr, scope.width, drawnAt, options.color, options.lineWidth, options.lineStyle)
    },
    axisLabels: (scope) =>
      options.axisLabelVisible
        ? [
            {
              price: options.price,
              text: scope.format(options.price),
              title: options.title || undefined,
              background: options.color,
            },
          ]
        : [],
    hitTest: (_x, y) => {
      if (options.id === null || !options.lineVisible || drawnAt === null || Math.abs(y - drawnAt) > HIT_PX) return null
      return options.draggable ? { id: options.id, cursor: 'ns-resize', drag } : { id: options.id, cursor: 'pointer' }
    },
    attached(next) {
      host = next
    },
    detached() {
      host = null
    },
  }
  return {
    primitive,
    options: () => ({ ...options }),
    applyOptions(patch: Partial<PriceLineOptions>) {
      options = { ...options, ...patch }
      host?.requestUpdate()
    },
    subscribeDrag(listener: (event: PriceLineDragEvent) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
