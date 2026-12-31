// SPDX-License-Identifier: AGPL-3.0-only
import { useLogo } from '@katana-ui/logos/react'
import { type ReactNode, useEffect, useRef, useState } from 'react'

/** 平时每隔这么久，随机挑一枚看得见的图标动一下。 */
const BEAT_MS = 1500
const BEAT: Keyframe[] = [
  { transform: 'none' },
  { transform: 'scale(1.22) rotate(-10deg)' },
  { transform: 'scale(1.08) rotate(8deg)' },
  { transform: 'none' },
]

/** 此刻真正露在外面的图标：滚出列表、被面板裁掉的不算。 */
const showing = new Set<Element>()
let watcher: IntersectionObserver | undefined
let watched = 0
let timer: ReturnType<typeof setInterval> | undefined

/**
 * 全页共用一个定时器，一次只动一枚：每枚各自循环，看盘页一百多枚主线程占用中位从 9% 到 15%，
 * 轮流一枚跟不动分不出差别（2026-12-31 实测）。
 */
function beat(): void {
  if (document.hidden || showing.size === 0) return
  const images = [...showing]
  images[Math.floor(Math.random() * images.length)]!.animate(BEAT, { duration: 700, easing: 'ease-in-out' })
}

/** 一枚图标加入轮流；返回退出。 */
export function joinBeat(image: Element): () => void {
  watcher ??= new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) showing.add(target)
      else showing.delete(target)
    }
  })
  timer ??= setInterval(beat, BEAT_MS)
  watcher.observe(image)
  watched++
  return () => {
    watcher?.unobserve(image)
    showing.delete(image)
    if (--watched > 0) return
    watcher?.disconnect()
    watcher = undefined
    clearInterval(timer)
    timer = undefined
  }
}

/** 会动的那一份。`#live` 打开图里的动作；`?live` 让浏览器当成另一张图，不然同一只在别处还有张静图时两张都不动。 */
export const liveSrc = (src: string): string => (src.endsWith('.svg') ? `${src}?live#live` : src)

/**
 * 一只股票的公司 logo；没下过图、没有这家的图时画 children（题材图标，或不画）。装饰性的，名字在旁边。
 * 鼠标到这一行时图形自己会动，见 scripts/logos-sync.mjs。
 */
export function StockLogo({ symbol, size = 15, children }: { symbol: string; size?: number; children?: ReactNode }) {
  const { src, onError, onLoad } = useLogo(symbol ? { symbol } : undefined)
  const ref = useRef<HTMLImageElement>(null)
  const [live, setLive] = useState(false)
  const shown = Boolean(src)
  useEffect(() => {
    const image = ref.current
    if (!shown || !image) return
    const row = image.closest('tr, li, button') ?? image
    const start = () => setLive(true)
    const stop = () => setLive(false)
    row.addEventListener('pointerenter', start)
    row.addEventListener('pointerleave', stop)
    const leave = joinBeat(image)
    return () => {
      row.removeEventListener('pointerenter', start)
      row.removeEventListener('pointerleave', stop)
      leave()
    }
  }, [shown])
  if (!src) return children ?? null
  return (
    <img
      ref={ref}
      className="kc-an-logo"
      src={live ? liveSrc(src) : src}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      loading="lazy"
      onError={onError}
      onLoad={onLoad}
    />
  )
}
