// SPDX-License-Identifier: AGPL-3.0-only
import { useState, type ReactNode } from 'react'
import { LoadingWait } from './LoadingWait'

/**
 * 包住「在等数据的那一块」：pending 为真时先什么也不画，500ms 后还没到才出骨架；到了以后，骨架出过的内容从 2px 模糊揭示到清晰，
 * 没出过的直接出现。pending 为真时 children 不挂载（它只在数据到了才有意义）。
 * fill：内容要撑满父级（面板主体）时给；表格这类嵌在流里的不用。撑满时骨架行数按容器高度量，嵌在流里的用 lines。
 * what / source：caption「加载 <内容> · <来源>」的两段（来源没有就省）；header：已经知道的真表头，骨架只占它下面。
 * 等了 2s 说「仍在加载」，10s 转琥珀条；给了 onRetry 条上才有「重试」。Loading 只管显示，不管取数，也不会中止它：晚到的数据照样替换掉错误态。
 * 给 React.lazy / Suspense 用的写法见 LoadingBoundary。
 */
export function Loading({
  pending,
  label,
  what,
  source,
  lines = 3,
  fill = false,
  header,
  onRetry,
  children,
}: {
  pending: boolean
  /** 读屏读的话；调用方有更具体的就给（「正在载入分析组件」）。 */
  label?: string
  what?: string
  source?: string | null
  lines?: number
  fill?: boolean
  header?: ReactNode
  onRetry?: () => void
  children: ReactNode
}) {
  const [revealed, setRevealed] = useState(false)
  if (pending)
    return (
      <LoadingWait
        label={label}
        what={what}
        source={source}
        lines={lines}
        fill={fill}
        header={header}
        onRetry={onRetry}
        onSettled={setRevealed}
      />
    )
  return <div className={`k-loading-content${fill ? ' is-fill' : ''}${revealed ? ' is-reveal' : ''}`}>{children}</div>
}
