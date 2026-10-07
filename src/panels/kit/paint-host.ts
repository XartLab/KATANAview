import type { Datafeed } from '@katanaview/chart'
import type { PaintScheduler } from './paint-scheduler'
import type { FromPaint, PaintSize, Painter, PainterFactory, ToPaint } from './paint-protocol'

// 画图 Worker 里的宿主：收主线程的消息，按面板种类建画家，把画布、数据源、标脏与回报交给它，把画交给调度器。
// 不认识具体面板：种类到画家的对应表由 Worker 入口传进来。

export type PaintHostOptions = {
  painters: Readonly<Record<string, PainterFactory>>
  /** 按数据源 id 取数据源；没有返回 null。 */
  feed: (source: string) => Datafeed | null
  scheduler: PaintScheduler
  post: (message: FromPaint) => void
}

type Mounted = { painter: Painter; canvas: OffscreenCanvas }

/** 按 CSS 尺寸与像素比设位图尺寸。 */
function sizeCanvas(canvas: OffscreenCanvas, size: PaintSize) {
  const width = Math.max(1, Math.round(size.width * size.ratio))
  const height = Math.max(1, Math.round(size.height * size.ratio))
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
}

export function createPaintHost({ painters, feed, scheduler, post }: PaintHostOptions) {
  const mounted = new Map<number, Mounted>()

  function handle(message: ToPaint): void {
    switch (message.type) {
      case 'mount': {
        const factory = painters[message.kind]
        const source = feed(message.source)
        if (!factory || !source) {
          post({ type: 'error', id: message.id, message: !factory ? `没有这种面板的画家：${message.kind}` : `没有这个数据源：${message.source}` })
          return
        }
        const { id, canvas } = message
        sizeCanvas(canvas, message.size)
        const painter = factory({
          canvas,
          feed: source,
          symbol: message.symbol,
          invalidate: () => scheduler.invalidate(id),
          report: (status) => post({ type: 'status', id, status }),
        }, message.view, message.size)
        mounted.set(id, { painter, canvas })
        scheduler.add(id, message.kind, () => painter.draw())
        return
      }
      case 'view': {
        const item = mounted.get(message.id)
        if (!item) return
        item.painter.view(message.view)
        scheduler.invalidate(message.id)
        return
      }
      case 'resize': {
        const item = mounted.get(message.id)
        if (!item) return
        sizeCanvas(item.canvas, message.size)
        item.painter.resize(message.size)
        scheduler.invalidate(message.id)
        return
      }
      case 'visible':
        scheduler.setVisible(message.id, message.visible)
        return
      case 'input':
        mounted.get(message.id)?.painter.input(message.input)
        return
      case 'unmount': {
        const item = mounted.get(message.id)
        if (!item) return
        scheduler.remove(message.id)
        item.painter.dispose()
        mounted.delete(message.id)
        return
      }
      case 'stats':
        post({ type: 'stats', samples: scheduler.takeSamples(message.reset) })
        return
    }
  }

  return { handle, invalidateAll: () => scheduler.invalidateAll(), size: () => mounted.size }
}
