// SPDX-License-Identifier: AGPL-3.0-only
import {
  Loading as LoadingBase,
  LoadingView as LoadingViewBase,
  MotionLoader,
  type LoadingPhase,
} from '@katana-ui/react'
import { Suspense, useCallback, useState, type ComponentProps, type Ref } from 'react'
import './loading.css'
import { useLoadingTexts } from './loading-texts'

// 图标尺寸沿用面板工具栏的小图标档。读屏由 Loading 的状态区负责。
function LoadingOrbit({ label, ref }: { label: string; ref?: Ref<HTMLSpanElement> }) {
  return (
    <span className="kc-loading-orbit" aria-hidden="true" ref={ref}>
      <MotionLoader label={label} variant="orbit" size={16} />
    </span>
  )
}

export type LoadingStateProps = Omit<ComponentProps<typeof LoadingBase>, 'texts' | 'labels' | 'phase'> & {
  phase?: LoadingPhase | null
  rows?: number
  measured?: boolean
  orbitRef?: Ref<HTMLSpanElement>
}

/**
 * 工作台统一的加载态入口（S2，#3783）：合并等数据（pending）、Suspense 边界（不传 pending）与固定阶段渲染（phase）。
 * - 传 phase：直接渲染对应阶段（LoadingView，供对话框等待层、测试与截图使用）。
 * - 不传 pending 且不传 phase：作为 Suspense 边界，沿用圆环等待反馈与内容揭示（KatanaUI Suspense 模式暂不支持 header，见 KatanaUI#589 B4）。
 * - 传 pending：委托给 @katana-ui/react 的 Loading，保留 500ms 延迟、2s 慢提示、10s 超时重试与最短停留。
 */
export function LoadingState(props: LoadingStateProps) {
  const labels = useLoadingTexts()
  const [revealed, setRevealed] = useState(false)
  const onOrbit = useCallback((el: HTMLSpanElement | null) => {
    if (el) setRevealed(true)
  }, [])
  const { header, orbitRef, phase, rows, measured, ...rest } = props

  if (phase !== undefined) {
    return (
      <LoadingViewBase
        labels={labels}
        phase={phase}
        label={rest.label}
        what={rest.what}
        source={rest.source}
        rows={rows ?? rest.lines ?? 3}
        measured={measured ?? false}
        fill={rest.fill ?? false}
        onRetry={rest.onRetry}
        header={
          <>
            {header}
            <LoadingOrbit label={labels.loadingLed} ref={orbitRef} />
          </>
        }
      />
    )
  }

  if (!('pending' in props)) {
    const { children, fill, ...waitProps } = rest
    return (
      <Suspense
        fallback={
          <div className={fill ? 'kc-panel-wait' : undefined}>
            <LoadingState {...waitProps} pending orbitRef={onOrbit} />
          </div>
        }
      >
        <div className={`k-loading-content${fill ? ' is-fill' : ''}${revealed ? ' is-reveal' : ''}`}>{children}</div>
      </Suspense>
    )
  }

  return (
    <LoadingBase
      {...rest}
      labels={labels}
      lines={1}
      header={
        <>
          {header}
          <LoadingOrbit label={labels.loadingLed} ref={orbitRef} />
        </>
      }
    />
  )
}
