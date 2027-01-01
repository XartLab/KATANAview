// SPDX-License-Identifier: AGPL-3.0-only
import { Loading as LoadingBase, LoadingView as LoadingViewBase, type LoadingPhase } from '@katana-ui/react'
import type { ComponentProps } from 'react'
import { useLoadingTexts } from './loading-texts'

export type LoadingStateProps = Omit<ComponentProps<typeof LoadingBase>, 'texts' | 'labels' | 'phase'> & {
  phase?: LoadingPhase | null
  rows?: number
  measured?: boolean
}

/**
 * 工作台统一的加载态入口（S2，#3783）：只配上中文，样子、500ms 延迟、2 秒慢提示、10 秒超时重试都用组件库的，
 * 这里不另画一套。传 phase 直接画那一段（对话框等待层、测试用）；不传 pending 就是 Suspense 边界。
 */
export function LoadingState(props: LoadingStateProps) {
  const labels = useLoadingTexts()
  const { phase, rows, measured, ...rest } = props
  if (phase === undefined) return <LoadingBase {...rest} labels={labels} />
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
      header={rest.header}
    />
  )
}
