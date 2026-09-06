'use client'

// 涨停梯队面板（A 股独有视图）。
//
// PanelSpec 风险边界：
// - 数据来源是个人维护的 TSP 研究数据服务（`/api/screener/limit-ladder`），**不是官方行情源**；
//   连板家数与成员状态只作研究参考，不能当撮合口径或合规披露使用。
// - 只适用于 A 股（沪 .SS/.SH、深 .SZ、北 .BJ）；其余交易品种显式「不适用」且根本不发请求。
// - 读取失败一律显式错误态：**不回落本地 fixture**，也不复用上一交易日缓存冒充当日梯队。
// - 盘中周期刷新只更新状态徽章，保留上一份梯队；四态（ok/empty/partial/error）在 UI 上可区分。

import { useEffect, useMemo, useState } from 'react'
import { createDataManagementHttpClient } from '@/lib/data-management-client'
import {
  isAShareInstrumentCode,
  isTspLimitUpResult,
  TSP_LIMIT_UP_SOURCE,
  type TspLimitUpResult,
  type TspLimitUpStock,
  type TspLimitUpTier,
} from '@/lib/tsp-market-flow'
import { PanelShell } from '../panel-shell'
import styles from './limit-up-ladder.module.css'
import type { FieldSpec, PanelSpec } from '@/lib/panel-spec'

type LadderDirection = 'up' | 'down'

const LADDER_DIRECTIONS: readonly LadderDirection[] = ['up', 'down']
const REFRESH_CHOICES: readonly string[] = ['15', '30', '60', '0']
const DEFAULT_DIRECTION: LadderDirection = 'up'
const DEFAULT_REFRESH = '30'
/** 每个梯队初始渲染的成员上限；超出折叠在「展开全部」后面，避免一字板几百家把面板撑爆。 */
const MEMBERS_PER_TIER = 24

const LIMIT_UP_LADDER_SETTINGS: FieldSpec[] = [
  {
    key: 'direction',
    label: '梯队方向',
    kind: 'select',
    default: 'up',
    options: [
      { value: 'up', label: '涨停梯队' },
      { value: 'down', label: '跌停梯队' },
    ],
  },
  {
    key: 'refreshSeconds',
    label: '刷新间隔',
    kind: 'select',
    default: '30',
    options: [
      { value: '15', label: '15 秒' },
      { value: '30', label: '30 秒' },
      { value: '60', label: '60 秒' },
      { value: '0', label: '手动' },
    ],
  },
]

/** 设置项校验回落：config 里的非法值一律回落到 schema 的默认值，不把脏值带进请求。 */
function readDirection(value: unknown): LadderDirection {
  return LADDER_DIRECTIONS.includes(value as LadderDirection) ? (value as LadderDirection) : DEFAULT_DIRECTION
}

function readRefreshSeconds(value: unknown): string {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
  return REFRESH_CHOICES.includes(text) ? text : DEFAULT_REFRESH
}

function errorResult(message: string): TspLimitUpResult {
  return { records: [], fetchedAt: null, source: TSP_LIMIT_UP_SOURCE, status: 'error', dropped: 0, error: message }
}

function statusLabel(result: TspLimitUpResult | null, loading: boolean): string {
  if (loading) return '读取中'
  if (!result) return '未加载'
  if (result.status === 'ok') return '已更新'
  if (result.status === 'empty') return '暂无数据'
  if (result.status === 'partial') return '部分数据'
  return '错误'
}

function formatFetchedAt(value: number | null): string {
  if (value == null) return '—'
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(value)
}

export function LimitUpLadderPanel({
  symbol,
  onSelect,
  onClose,
  config,
  onConfigChange,
}: {
  /** 当前主组交易品种；A 股门控的输入。 */
  symbol: string
  onSelect?: (symbol: string) => void
  onClose?: () => void
  config?: Record<string, unknown>
  onConfigChange?: (next: Record<string, unknown>) => void
}) {
  const client = useMemo(() => createDataManagementHttpClient(), [])
  const [result, setResult] = useState<TspLimitUpResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [readKey, setReadKey] = useState(0)
  const [expandedTiers, setExpandedTiers] = useState<Set<number>>(() => new Set())
  // onConfigChange 存在 → 面板受控，渲染值只来自 config；缺席 → 本地 state 兜底（工具栏照常可用）。
  const [localConfig, setLocalConfig] = useState<Record<string, unknown>>(() => ({ ...config }))
  const activeConfig = onConfigChange ? config ?? {} : localConfig
  const direction = readDirection(activeConfig.direction)
  const refreshSeconds = readRefreshSeconds(activeConfig.refreshSeconds)
  const directionLabel = direction === 'down' ? '跌停' : '涨停'
  // A 股门控：只有沪、深、北交易品种适用本面板；其余显式「不适用」，不读 TSP、不回落 fixture。
  const applicable = isAShareInstrumentCode(symbol)

  function updateConfig(patch: Record<string, unknown>) {
    if (onConfigChange) onConfigChange({ ...config, ...patch })
    else setLocalConfig((current) => ({ ...current, ...patch }))
  }

  useEffect(() => {
    if (!applicable) return
    let cancelled = false

    async function read() {
      setRefreshing(true)
      const envelope = await client.getLimitUpLadder({ direction })
      // 卸载/参数变更后不再 setState，避免过期响应覆盖新方向的数据。
      if (cancelled) return
      setResult(isTspLimitUpResult(envelope) ? envelope : errorResult('梯队数据格式无效'))
      setLoading(false)
      setRefreshing(false)
    }

    void read()
    const intervalMs = Number(refreshSeconds) * 1000
    // 「手动」（0 秒）不建定时器；间隔变化会重建定时器，卸载时清理。
    if (!(intervalMs > 0)) {
      return () => {
        cancelled = true
      }
    }
    const timer = setInterval(() => {
      void read()
    }, intervalMs)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [applicable, client, direction, refreshSeconds, readKey])

  const tiers = useMemo<TspLimitUpTier[]>(() => {
    const records = result?.records ?? []
    return [...records].sort((a, b) => b.boards - a.boards)
  }, [result])

  const summary = useMemo(() => {
    let total = 0
    let maxBoards = 0
    for (const tier of tiers) {
      total += tier.count
      if (tier.boards > maxBoards) maxBoards = tier.boards
    }
    return { total, maxBoards }
  }, [tiers])

  const currentResult = result ?? errorResult('尚未读取')
  const label = applicable ? statusLabel(result, loading || refreshing) : '不适用'
  const badgeClass = styles[`status-${currentResult.status}`] ?? ''

  // 非 A 股交易品种：只渲染显式「不适用」，不展示工具栏、来源行或任何梯队数据。
  if (!applicable) {
    return (
      <PanelShell
        icon="stairs"
        title="涨停梯队"
        hint="TSP · A 股研究"
        onClose={onClose}
        bodyClassName={styles.body}
        headerExtra={<span className={`${styles.statusBadge} ${styles['status-error']}`}>{label}</span>}
      >
        <div className={styles.state} role="status">
          <strong>不适用于当前交易品种</strong>
          <span>
            {symbol.trim() || '—'} 不属于 A 股（沪、深、北）；涨停梯队只读 TSP 的 A 股研究数据，未显示本地 fixture。
          </span>
        </div>
      </PanelShell>
    )
  }

  return (
    <PanelShell
      icon="stairs"
      title={`${directionLabel}梯队`}
      hint="TSP · A 股研究"
      onClose={onClose}
      bodyClassName={styles.body}
      headerExtra={<span className={`${styles.statusBadge} ${badgeClass}`}>{label}</span>}
    >
      <div className={`${styles.toolbar} no-drag`}>
        <label className={styles.field}>
          <span>方向</span>
          <select
            value={direction}
            onChange={(event) => updateConfig({ direction: readDirection(event.target.value) })}
            aria-label="梯队方向"
          >
            <option value="up">涨停梯队</option>
            <option value="down">跌停梯队</option>
          </select>
        </label>
        <label className={styles.field}>
          <span>刷新</span>
          <select
            value={refreshSeconds}
            onChange={(event) => updateConfig({ refreshSeconds: readRefreshSeconds(event.target.value) })}
            aria-label="刷新间隔"
          >
            <option value="15">15 秒</option>
            <option value="30">30 秒</option>
            <option value="60">60 秒</option>
            <option value="0">手动</option>
          </select>
        </label>
        <button
          type="button"
          className={styles.refreshButton}
          onClick={() => setReadKey((key) => key + 1)}
        >
          刷新
        </button>
      </div>

      <div className={styles.sourceLine}>
        <span>{currentResult.source}</span>
        <span>更新于 {formatFetchedAt(currentResult.fetchedAt)}</span>
      </div>

      {loading && <div className={styles.state}>正在读取 TSP {directionLabel}梯队数据…</div>}
      {!loading && currentResult.status === 'error' && (
        <div className={styles.state} role="alert">
          <strong>{directionLabel}梯队数据暂不可用</strong>
          <span>未显示本地 fixture，数据源恢复后可重新读取。</span>
          <button
            type="button"
            className="md-button md-button-tonal"
            onClick={() => {
              setLoading(true)
              setResult(null)
              setExpandedTiers(new Set())
              setReadKey((key) => key + 1)
            }}
          >
            重试
          </button>
        </div>
      )}
      {!loading && currentResult.status === 'empty' && (
        <div className={styles.state}>当日暂无{directionLabel}梯队数据</div>
      )}
      {!loading && currentResult.status === 'partial' && (
        <div className={styles.warning} role="status">
          {currentResult.warning ?? '部分记录无效，已丢弃非法记录'}
        </div>
      )}
      {!loading && currentResult.status !== 'error' && tiers.length > 0 && (
        <>
          <div className={styles.summary}>
            <div className={styles.summaryMetrics}>
              <span>
                总家数 <strong>{summary.total}</strong>
              </span>
              <span>
                最高连板 <strong>{summary.maxBoards}板</strong>
              </span>
              <span>
                梯队数 <strong>{tiers.length}</strong>
              </span>
            </div>
            <div className={styles.distribution}>
              {tiers.map((tier) => `${tier.boards}板 ${tier.count}`).join(' · ')}
            </div>
          </div>
          <div className={styles.list}>
            {tiers.map((tier) => {
              const expanded = expandedTiers.has(tier.boards)
              const ordered = [...tier.stocks].sort((a, b) => b.changePct - a.changePct)
              const members = expanded ? ordered : ordered.slice(0, MEMBERS_PER_TIER)
              const hidden = ordered.length - members.length
              return (
                <section key={tier.boards} className={styles.tier}>
                  <div className={styles.tierHeader}>
                    <h3>{tier.boards}板</h3>
                    <div className={styles.headerActions}>
                      <span className="signal-badge">{tier.count} 家</span>
                      {ordered.length > MEMBERS_PER_TIER && (
                        <button
                          type="button"
                          className={styles.expandButton}
                          aria-expanded={expanded}
                          onClick={() => {
                            setExpandedTiers((current) => {
                              const next = new Set(current)
                              if (expanded) next.delete(tier.boards)
                              else next.add(tier.boards)
                              return next
                            })
                          }}
                        >
                          {expanded ? '收起' : '展开全部'}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className={styles.members}>
                    {members.map((stock: TspLimitUpStock) => (
                      <button
                        type="button"
                        className={styles.member}
                        key={`${tier.boards}-${stock.symbol}`}
                        onClick={() => onSelect?.(stock.symbol)}
                        title={`切换主组至 ${stock.symbol}`}
                      >
                        <span className="cell-symbol">{stock.symbol}</span>
                        <span className="cell-name">{stock.name}</span>
                        {/* 上游 change_pct 已经是百分点（10.02 = 涨 10.02%），原样展示不再换算。 */}
                        <span className={stock.changePct >= 0 ? 'value-up' : 'value-down'}>
                          {`${stock.changePct > 0 ? '+' : ''}${stock.changePct.toFixed(2)}%`}
                        </span>
                        {stock.status !== undefined && <span className={styles.memberStatus}>{stock.status}</span>}
                      </button>
                    ))}
                    {hidden > 0 && (
                      <span className={styles.memberOverflow}>还有 {hidden} 家，请展开查看</span>
                    )}
                  </div>
                </section>
              )
            })}
          </div>
        </>
      )}
    </PanelShell>
  )
}

export const LIMIT_UP_LADDER_SPEC: PanelSpec<'limitup'> = {
  type: 'limitup',
  component: LimitUpLadderPanel,
  meta: {
    label: '涨停梯队',
    icon: 'stairs',
    w: 4,
    h: 11,
    minW: 3,
    minH: 8,
    lane: { tier: 'WARM', transport: 'query', mode: 'PARTIAL' },
  },
  commands: ['LADDER', 'LIMITUP'],
  quoteBound: false,
  multiInstance: false,
  settings: LIMIT_UP_LADDER_SETTINGS,
}
