// SPDX-License-Identifier: AGPL-3.0-only AND LicenseRef-KoiPond-Attribution
// 组件外壳（props 与 ref 的形状）取自上游 src/app/components/koi-pond/koi-pond.tsx，写法改成 React 19 的 ref 属性与 useEffectEvent，见 vendor/README.md。
import { useEffect, useEffectEvent, useImperativeHandle, useRef, type Ref } from 'react'
import { useThemeRevision } from '../../styles/appearance'
import { readPalette } from './koi-palette'
import type { PondMood } from './vendor/mood'
import { PondEngine } from './vendor/pond-engine'

export type { PondMood }

export type KoiPondHandle = {
  /** 让一条鱼现在就跃出水面（优先挑靠近水面、不忙的）；没有合适的返回 false。 */
  leap(): boolean
  /** 现在放出黄金锦鲤；池里已经有一条返回 false。 */
  spawnGolden(): boolean
  /** 一石入水：冲击波从锚点扩满画布，水池褪去；画布清空、池子停下后 resolve。之后再调直接 resolve。 */
  splash(): Promise<void>
}

export type KoiPondProps = {
  ref?: Ref<KoiPondHandle>
  /** 画布的版式交给调用方（默认铺满父级，不拦截指针）。 */
  className?: string
  /** 要演出的连接状态，默认平常游。 */
  mood?: PondMood
  /** 状态事件发生处的 CSS 选择器，默认第一个 `[data-koi-avoid]` 元素，再没有就是画布中心。 */
  anchor?: string
  /** 每 25 到 60 秒有一条鱼自己跃出水面，默认关。 */
  leaps?: boolean
  /** 画布自己垫上主题背景色，水池不透明，一石入水时才把下面的页面露出来。默认关（画布透明）。 */
  backdrop?: boolean
  /** 新池子里同时有黄金锦鲤的概率，默认 1/50；只在池子创建时读。 */
  goldenChance?: number
  /** 一石入水的每一帧回调波前走了多远（0 到 1），页面可以跟着淡入内容。 */
  onSplashProgress?: (progress: number) => void
}

/** 用等宽字符刻出来的一池锦鲤，铺在页面底下；配色取主题 token，换主题只重读变量，画布不重建。 */
export function KoiPond({
  ref,
  className,
  mood = 'absent',
  anchor,
  leaps = false,
  backdrop = false,
  goldenChance,
  onSplashProgress,
}: KoiPondProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<PondEngine | null>(null)
  const themeRevision = useThemeRevision()

  useImperativeHandle(
    ref,
    () => ({
      leap: () => engineRef.current?.leap() ?? false,
      spawnGolden: () => engineRef.current?.spawnGolden() ?? false,
      splash: () => engineRef.current?.splash() ?? Promise.resolve(),
    }),
    [],
  )

  // 引擎只在挂载时建一次；创建时的参数读当时最新的 props，之后各自的 effect 跟进。进度回调始终是最新的那个。
  const reportProgress = useEffectEvent((p: number) => onSplashProgress?.(p))
  const createEngine = useEffectEvent((canvas: HTMLCanvasElement) => {
    return new PondEngine(canvas, {
      palette: readPalette(canvas),
      backdrop,
      leaps,
      goldenChance,
      onSplashProgress: (p) => reportProgress(p),
    })
  })

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const engine = createEngine(canvas)
    engineRef.current = engine
    return () => {
      engine.destroy()
      engineRef.current = null
    }
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas) engineRef.current?.setPalette(readPalette(canvas))
  }, [themeRevision])

  useEffect(() => {
    engineRef.current?.setLeaps(leaps)
  }, [leaps])

  useEffect(() => {
    engineRef.current?.setBackdrop(backdrop)
  }, [backdrop])

  useEffect(() => {
    engineRef.current?.setMood(mood, anchor)
  }, [mood, anchor])

  return <canvas ref={canvasRef} aria-hidden="true" className={className ? `k-koi-pond ${className}` : 'k-koi-pond'} />
}
