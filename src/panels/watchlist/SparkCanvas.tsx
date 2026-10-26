// SPDX-License-Identifier: AGPL-3.0-only
import { drawSparkline } from '@katanaview/chart'
import { useEffect, useRef, useState } from 'react'
import { sparkTone, type SparkTone } from './spark-model'

// 「走势」列的画布（#704）：图表包的 drawSparkline，涨用涨色、跌用跌色（读 token，跟着「红涨绿跌」设置），没动过用中性色。

const TONE_TOKEN: Record<SparkTone, string> = { up: '--pnl-up', down: '--pnl-down', flat: '--ink-300' }

/** 画布跟着格子的大小（ResizeObserver），按设备像素比画；数或大小变了重画。 */
export function SparkCanvas({ values, label }: { values: readonly number[]; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState<{ width: number; height: number; dpr: number } | null>(null)
  // 每秒都有新的现价：按内容比，没变不重画。
  const valuesKey = values.join(',')

  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ width: Math.floor(width), height: Math.floor(height), dpr: window.devicePixelRatio || 1 })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const element = canvas.current
    if (!element || !size || size.width <= 0 || size.height <= 0) return
    const series = valuesKey.split(',').map(Number)
    element.width = Math.round(size.width * size.dpr)
    element.height = Math.round(size.height * size.dpr)
    const ctx = element.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, element.width, element.height)
    const color = getComputedStyle(element).getPropertyValue(TONE_TOKEN[sparkTone(series)]).trim()
    drawSparkline(ctx, series, { ...size, color })
  }, [valuesKey, size])

  return <canvas ref={canvas} role="img" aria-label={label} />
}
