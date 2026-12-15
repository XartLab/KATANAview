// SPDX-License-Identifier: AGPL-3.0-only
import { coolingLeft, queuedOf } from '@katanaview/market/dataset-ops'
import { useLingui } from '@lingui/react/macro'
import type { DatasetStatus, RateSnapshot } from '../../connections/data-status'
import { formatDate, formatTime } from '../../time/format'
import type { ClearImpact } from './data-status-model'
import type { OpState } from './use-dataset-ops'

// 数据集操作（#2860）的文案：进度与结果写成一句话（几天、几行、失败原因），限速排队一格的字与悬停构成，清除的影响。
// 服务只回结构（原因码、行数、区间），句子由界面按语言拼；上游的失败原文照原样放进去。日期写 UTC 日（同这个面板的覆盖与缺口）。

const DAY = 86_400_000

export function useOpText() {
  const { t } = useLingui()
  const range = (from: number, to: number) => {
    const first = formatDate(from, 'utc')
    const last = formatDate(to - DAY, 'utc')
    return first === last ? first : `${first} ~ ${last}`
  }
  /** 周期的名字（「日 K」「分钟 K」），不认识的 schema 照原样写。 */
  const periodName = (schema: string) =>
    schema === 'ohlcv-1d'
      ? t`日 K`
      : schema === 'ohlcv-1h'
        ? t`小时 K`
        : schema === 'ohlcv-1m'
          ? t`分钟 K`
          : schema === 'ohlcv-1s'
            ? t`秒 K`
            : schema
  const errorText = (code: string, reason?: string) => {
    switch (code) {
      case 'read_only':
        return t`别的进程持有仓库的写入锁，这里只能看`
      case 'no_source':
        return t`这个序列原来的来源现在没连上`
      case 'no_derived':
        return t`这个数据集没有派生数据`
      case 'busy':
        return t`这个数据集正在做别的操作，等它做完`
      case 'offline':
        return t`没连上本机服务（或中途断开）`
      case 'no_coverage':
        return t`本机还没有这个数据集的数据`
      case 'unknown_series':
        return t`本机已经没有这个数据集了`
      default:
        return reason ? t`没做成：${reason}` : t`没做成（${code}）`
    }
  }

  /** 一个数据集当前操作的一句话；空闲是 null。 */
  const describe = (state: OpState, dataset: Pick<DatasetStatus, 'calendar'>): string => {
    if (state.phase === 'queued') {
      const ahead = state.ahead ?? 0
      return t`排队中：同一个来源前面还有 ${ahead} 个操作`
    }
    if (state.error) return errorText(state.error.code, state.error.reason)
    const result = state.result
    if (!result) {
      const step = state.progress
      if (!step || step.total === 0) return t`开始…`
      const { done, total, rows } = step
      return t`第 ${done} / ${total} 段 · 已写 ${rows} 行`
    }
    switch (result.kind) {
      case 'sync':
      case 'extend': {
        const parts: string[] = []
        const { rows, days } = result
        if (result.kind === 'sync' && result.upToDate) parts.push(t`已经是最新（到 ${result.final ?? ''}）`)
        else if (result.failed !== undefined) {
          const done = state.progress?.done ?? 0
          const total = result.chunks
          parts.push(t`取到第 ${done + 1} / ${total} 段失败：${result.failed}`)
          if (rows > 0) parts.push(t`失败前已写 ${days} 个交易日、${rows} 行`)
        } else if (rows > 0) {
          const span = range(result.from, result.to)
          parts.push(
            result.kind === 'sync'
              ? t`补了 ${days} 个交易日、${rows} 行（${span}）`
              : t`往前补了 ${days} 个交易日、${rows} 行（${span}）`,
          )
        } else if (result.confirmed > 0 && result.returnedEmpty === 0)
          parts.push(t`这段时间按交易日历没有交易，记为已覆盖`)
        else parts.push(t`没有取到新的数据`)
        if (result.returnedEmpty > 0) {
          const empty = result.returnedEmpty
          parts.push(t`${empty} 段来源回了空，没记覆盖，下次再试`)
        }
        if (result.kind === 'sync' && result.pending)
          parts.push(
            dataset.calendar === 'cn'
              ? t`${result.pending} 盘中，收盘后定版（15:30）`
              : t`${result.pending} 还没过完，过完再取`,
          )
        return parts.join(' · ')
      }
      case 'clear': {
        const { rows } = result
        return result.from !== null && result.to !== null
          ? t`已清除 ${rows} 行（${range(result.from, result.to)}）`
          : t`已清除 ${rows} 行`
      }
      case 'recompute': {
        const count = result.items.length
        const rows = result.items.reduce((sum, item) => sum + item.rows, 0)
        return t`重算了 ${count} 项派生数据、${rows} 行`
      }
    }
  }

  /** 限速排队一格的字（复制、导出同这个）与悬停的构成。 */
  const rateCell = (rate: RateSnapshot) => {
    const queued = queuedOf(rate)
    const left = Math.ceil(coolingLeft(rate) / 1000)
    return left > 0 ? t`${queued} · 冷却 ${left} 秒` : String(queued)
  }
  const rateTitle = (rate: RateSnapshot) => {
    const { queuedOps, waitingRequests, runningOps, usedLastMinute, rpm } = rate
    const left = Math.ceil(coolingLeft(rate) / 1000)
    const at = formatTime(rate.at)
    const cooling = left > 0 ? t`冷却还剩 ${left} 秒（连续失败后暂停）` : t`没在冷却`
    return [
      t`排队：${queuedOps} 个操作、${waitingRequests} 个请求在等令牌`,
      t`正在跑 ${runningOps} 个操作（同一个来源一次一个）`,
      t`近 1 分钟用了 ${usedLastMinute} / ${rpm} 次`,
      cooling,
      t`截至 ${at}`,
    ].join('\n')
  }

  const impactText = (impact: ClearImpact) => {
    const period = periodName(impact.kind === 'watch-daily' ? 'ohlcv-1d' : impact.schema)
    const { instrument } = impact
    switch (impact.kind) {
      case 'chart':
        return t`图表与回放：${instrument} 的${period} 历史要重新向来源取，连不上来源时是空的`
      case 'health':
        return t`「体检」页：${instrument} 的${period} 体检没有数可查`
      case 'watch-daily':
        return t`自选：${instrument} 的近一年日 K 会显示没备齐`
    }
  }

  return { describe, errorText, rateCell, rateTitle, impactText, periodName, range }
}
