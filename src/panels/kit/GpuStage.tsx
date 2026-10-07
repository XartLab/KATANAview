import { createContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { usePaint } from './paint-client'
import type { PaintRegion, PaintSize } from './paint-protocol'

// 整个工作区共用的一块 GPU 画布（决策记录 0006）：盖在工作区底下（z-index −1），整块交给画图 Worker；
// 用它的面板（热力图）把自己那块的背景留空，舞台在 Worker 里按各面板的位置用 viewport + scissor 各画一块。
// 这里量位置：一个 ResizeObserver 看着舞台与所有用舞台的面板，任何一个尺寸变了就把所有面板重量一遍
// （拖分隔条时，一个面板变大，旁边那个往往只挪了位置、没变尺寸）。
// 画布在副作用里现建（跟 PaintSurface 一样）：transferControlToOffscreen 一块画布只能调一次，重挂时换一块新的。

export type StageTracker = {
  /** 盯住一块元素在舞台上的位置；变了才回调。返回取消函数。 */
  track(box: HTMLElement, onRegion: (region: PaintRegion) => void): () => void
}

export const GpuStageContext = createContext<StageTracker | null>(null)

type Tracked = { onRegion: (region: PaintRegion) => void; last: string }

const sameRegion = (region: PaintRegion) => `${region.x},${region.y},${region.width},${region.height}`

export function GpuStage({ children }: { children: ReactNode }) {
  const paint = usePaint()
  const holderRef = useRef<HTMLDivElement>(null)
  const [tracker] = useState(() => {
    const boxes = new Map<HTMLElement, Tracked>()
    const measure = (box: HTMLElement, entry: Tracked) => {
      const stage = holderRef.current?.getBoundingClientRect()
      if (!stage) return
      const rect = box.getBoundingClientRect()
      const region = { x: rect.left - stage.left, y: rect.top - stage.top, width: rect.width, height: rect.height }
      const key = sameRegion(region)
      if (key === entry.last) return
      entry.last = key
      entry.onRegion(region)
    }
    const relayout = () => { for (const [box, entry] of boxes) measure(box, entry) }
    const observer = new ResizeObserver(relayout)
    const value: StageTracker & { observer: ResizeObserver } = {
      observer,
      track(box, onRegion) {
        const entry = { onRegion, last: '' }
        boxes.set(box, entry)
        observer.observe(box)
        measure(box, entry)
        return () => {
          boxes.delete(box)
          observer.unobserve(box)
        }
      },
    }
    return value
  })

  useEffect(() => {
    const holder = holderRef.current!
    const canvas = document.createElement('canvas')
    holder.append(canvas)
    const measure = (): PaintSize => ({ width: holder.clientWidth, height: holder.clientHeight, ratio: window.devicePixelRatio || 1 })
    paint.stage(canvas.transferControlToOffscreen(), measure())
    // 舞台自己的尺寸另看一份：变了要告诉 Worker 改画布尺寸（tracker 的观察者只管面板位置）。
    const resize = new ResizeObserver(() => paint.stageSize(measure()))
    resize.observe(holder)
    tracker.observer.observe(holder)
    return () => {
      resize.disconnect()
      tracker.observer.unobserve(holder)
      canvas.remove()
    }
  }, [paint, tracker])

  return <GpuStageContext.Provider value={tracker}>
    <div ref={holderRef} className="kc-gpu-stage" aria-hidden="true" />
    {children}
  </GpuStageContext.Provider>
}
