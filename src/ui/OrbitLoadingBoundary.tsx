// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense, useCallback, useState, type ComponentProps } from 'react'
import { Loading } from './Loading'

// 库的 Suspense 模式忽略 header。只在等待时挂载同一套 Loading，避免每个面板按高度铺满骨架。
export function OrbitLoadingBoundary({
  children,
  fill,
  ...props
}: Omit<ComponentProps<typeof Loading>, 'pending' | 'phase' | 'header' | 'source' | 'orbitRef'>) {
  const [revealed, setRevealed] = useState(false)
  const onOrbit = useCallback((el: HTMLSpanElement | null) => {
    if (el) setRevealed(true)
  }, [])
  return (
    <Suspense
      fallback={
        <div className={fill ? 'kc-panel-wait' : undefined}>
          <Loading {...props} pending orbitRef={onOrbit} />
        </div>
      }
    >
      <div className={`k-loading-content${fill ? ' is-fill' : ''}${revealed ? ' is-reveal' : ''}`}>{children}</div>
    </Suspense>
  )
}
