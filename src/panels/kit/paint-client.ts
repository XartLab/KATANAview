import { createContext, useContext } from 'react'
import type { FromPaint, PaintInput, PaintRegion, PaintSamples, PaintSize, ToPaint } from './paint-protocol'

// 主线程这边跟画图 Worker 说话的客户端：面板挂上画布、改画法参数、报尺寸与可见性、转输入；Worker 回报的状态按面板分发。
// Worker 由入口（main.tsx）建好传进来，面板只经 usePaint() 拿客户端，不知道 Worker 在哪。

/** Worker 满足的那一点接口（测试用假的）。 */
export type PaintPort = {
  postMessage(message: ToPaint, transfer?: Transferable[]): void
  addEventListener(type: 'message', listener: (event: MessageEvent<FromPaint>) => void): void
}

export type PaintHandle = {
  view(view: unknown): void
  resize(size: PaintSize): void
  visible(visible: boolean): void
  input(input: PaintInput): void
  /** 这块画布在共用 GPU 舞台上的位置（用舞台的面板才报）。 */
  region(region: PaintRegion | null): void
  dispose(): void
}

export type PaintMountInit = { kind: string; canvas: OffscreenCanvas; source: string; symbol: string; size: PaintSize; view: unknown; region?: PaintRegion | null }

export type PaintClient = {
  mount(init: PaintMountInit, onStatus: (status: unknown) => void, onError?: (message: string) => void): PaintHandle
  /** 整个工作区共用的 GPU 画布交给 Worker；换一块就再调一次。 */
  stage(canvas: OffscreenCanvas, size: PaintSize): void
  stageSize(size: PaintSize): void
  /** 开发用：取「标脏到画完」的延迟样本。 */
  stats(reset?: boolean): Promise<PaintSamples>
}

export function createPaintClient(port: PaintPort): PaintClient {
  let next = 1
  const listeners = new Map<number, { status: (status: unknown) => void; error?: (message: string) => void }>()
  const waiting: ((samples: PaintSamples) => void)[] = []
  port.addEventListener('message', ({ data }) => {
    if (data.type === 'status') listeners.get(data.id)?.status(data.status)
    else if (data.type === 'error') listeners.get(data.id)?.error?.(data.message)
    else waiting.shift()?.(data.samples)
  })
  return {
    mount(init, onStatus, onError) {
      const id = next++
      listeners.set(id, { status: onStatus, error: onError })
      port.postMessage({ type: 'mount', id, ...init }, [init.canvas])
      let alive = true
      const send = (message: ToPaint) => { if (alive) port.postMessage(message) }
      return {
        view: (view) => send({ type: 'view', id, view }),
        resize: (size) => send({ type: 'resize', id, size }),
        visible: (visible) => send({ type: 'visible', id, visible }),
        input: (input) => send({ type: 'input', id, input }),
        region: (region) => send({ type: 'region', id, region }),
        dispose() {
          send({ type: 'unmount', id })
          alive = false
          listeners.delete(id)
        },
      }
    },
    stage(canvas, size) {
      port.postMessage({ type: 'stage', canvas, size }, [canvas])
    },
    stageSize(size) {
      port.postMessage({ type: 'stage-size', size })
    },
    stats(reset = false) {
      return new Promise((resolve) => {
        waiting.push(resolve)
        port.postMessage({ type: 'stats', reset })
      })
    },
  }
}

export const PaintContext = createContext<PaintClient | null>(null)

export function usePaint(): PaintClient {
  const client = useContext(PaintContext)
  if (!client) throw new Error('PaintContext missing')
  return client
}
