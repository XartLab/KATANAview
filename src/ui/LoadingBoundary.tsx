// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense, useState, type ReactNode } from 'react'
import { LoadingWait } from './LoadingWait'

/**
 * Suspense 的写法：`<Suspense fallback>` 换成它，等的是 React.lazy 或 use() 的 promise。
 * 骨架的延迟与揭示和 Loading 是同一套（fallback 显示了多久、出没出过骨架，都由 LoadingWait 判断）。
 */
export function LoadingBoundary({
  label,
  lines = 3,
  fill = false,
  children,
}: {
  label?: string
  lines?: number
  fill?: boolean
  children: ReactNode
}) {
  const [revealed, setRevealed] = useState(false)
  return (
    <Suspense fallback={<LoadingWait label={label} lines={lines} onSettled={setRevealed} />}>
      <div className={`k-loading-content${fill ? ' is-fill' : ''}${revealed ? ' is-reveal' : ''}`}>{children}</div>
    </Suspense>
  )
}
