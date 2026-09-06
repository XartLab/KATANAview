'use client'

// TSP 支撑面板共用的四态与 provenance 展示层：状态徽标、来源行、四态提示、非 A 股「不适用」分支。
// 纯展示，没有网络层——数据获取一律走 lib/data-management-client.ts 的唯一客户端边界。
// 展示语言沿用概念成分面板：来源、获取时间、降级状态在使用者可见位置始终显式，
// 任何降级分支都明说「未显示本地 fixture」。

import type { ReactNode } from 'react'
import type { TspReadStatus } from '@/lib/tsp-envelope'

import styles from './tsp-panel-state.module.css'

/** 面板只消费信封的外壳字段；记录类型由各面板自己带。TspResult<T> 可直接传入。 */
export type TspView = {
  status: TspReadStatus
  fetchedAt: number | null
  source: string
  dropped: number
  warning?: string
  error?: string
}

export function tspStatusLabel(view: TspView | null, loading: boolean): string {
  if (loading) return '读取中'
  if (view === null) return '未加载'
  if (view.status === 'ok') return '已更新'
  if (view.status === 'empty') return '暂无数据'
  if (view.status === 'partial') return '部分数据'
  return '错误'
}

export function formatTspFetchedAt(value: number | null): string {
  if (value == null) return '—'
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(value)
}

export function TspStatusBadge({ status, label }: { status: TspReadStatus; label: string }) {
  return <span className={`${styles.statusBadge} ${styles[`status-${status}`]}`}>{label}</span>
}

/** 来源、结果截止时间与获取时间：TSP 是个人维护的研究数据服务，这三项一个都不省。 */
export function TspSourceLine({ view, asOf }: { view: TspView; asOf?: string }) {
  return (
    <div className={styles.sourceLine}>
      <span>{view.source}</span>
      {asOf !== undefined && <span>结果截止 {asOf}</span>}
      <span>更新于 {formatTspFetchedAt(view.fetchedAt)}</span>
    </div>
  )
}

/**
 * 四态提示：`ok` 返回 null（由面板渲染数据），其余三态各自显式。
 * `empty`（没有符合条件的标的）与 `error`（数据源坏了）在使用者眼里必须可区分。
 */
export function TspStateNotice({
  view,
  loading,
  label,
  emptyHint,
  onRetry,
}: {
  view: TspView | null
  loading: boolean
  /** 读的名字，用于「正在读取 X…」「X 暂不可用」文案。 */
  label: string
  emptyHint?: ReactNode
  onRetry?: () => void
}) {
  if (loading) return <div className={styles.state}>正在读取{label}…</div>
  if (view === null) return null
  if (view.status === 'error') {
    return (
      <div className={styles.state} role="alert">
        <strong>{label}暂不可用</strong>
        <span>{view.error ?? '数据源未返回有效结果'}</span>
        <span>未显示本地 fixture，数据源恢复后可重新读取。</span>
        {onRetry !== undefined && (
          <button type="button" className="md-button md-button-tonal" onClick={onRetry}>
            重试
          </button>
        )}
      </div>
    )
  }
  if (view.status === 'empty') {
    return (
      <div className={styles.state} role="status">
        {emptyHint ?? `暂无${label}`}
      </div>
    )
  }
  if (view.status === 'partial') {
    return (
      <div className={styles.warning} role="status">
        {view.warning ?? `部分记录无效，已丢弃 ${view.dropped} 条非法记录`}
      </div>
    )
  }
  return null
}

/** 非 A 股交易品种：只渲染显式「不适用」，不读 TSP、不回落 fixture。 */
export function TspNotApplicableState({ symbol, scope }: { symbol: string; scope: string }) {
  return (
    <div className={styles.state} role="status">
      <strong>不适用于当前交易品种</strong>
      <span>
        {symbol.trim() || '—'} 不属于 A 股（沪、深、北）；本面板只读 TSP 的{scope}，未显示本地 fixture。
      </span>
    </div>
  )
}
