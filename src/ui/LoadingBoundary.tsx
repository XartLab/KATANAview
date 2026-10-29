// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense, useState, type ReactNode } from 'react'
import { LoadingWait } from './LoadingWait'

/**
 * Suspense 的写法：`<Suspense fallback>` 换成它，等的是 React.lazy 或 use() 的 promise。
 * 骨架的延迟、2s / 10s 两段与揭示和 Loading 是同一套（fallback 显示了多久、出没出过骨架，都由 LoadingWait 判断）。
 * 等的是代码不是数据，所以没有来源；onRetry 由外面换 key 重建（重试时 Suspense 重新计时）。
 */
export function LoadingBoundary({
  label,
  what,
  lines = 3,
  fill = false,
  onRetry,
  children,
}: {
  label?: string
  what?: string
  lines?: number
  fill?: boolean
  onRetry?: () => void
  children: ReactNode
}) {
  const [revealed, setRevealed] = useState(false)
  return (
    <Suspense
      fallback={
        <LoadingWait label={label} what={what} lines={lines} fill={fill} onRetry={onRetry} onSettled={setRevealed} />
      }
    >
      <div className={`k-loading-content${fill ? ' is-fill' : ''}${revealed ? ' is-reveal' : ''}`}>{children}</div>
    </Suspense>
  )
}
