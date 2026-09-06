'use client'

// 筛选面板：TSP 选股能力的消费端——内置策略清单、内置策略运行、自定义条件运行、缓存结果。
// 数据一律经 lib/data-management-client.ts 的唯一客户端边界 + /api/data-management 代理，
// 面板层不自己 fetch 上游、不新增数据获取抽象、不回落 fixture。
// 非 A 股交易品种显式「不适用」；上游失败显式错误态。

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createDataManagementHttpClient } from '@/lib/data-management-client'
import { fmtPct, fmtPrice } from '@/lib/market-data'
import {
  isAShareInstrumentCode,
  type TspScreenerCacheEntry,
  type TspScreenerHit,
  type TspScreenerStrategy,
} from '@/lib/tsp-market-flow'
import type { TspResult } from '@/lib/tsp-envelope'
import { PanelShell } from '../panel-shell'
import {
  TspNotApplicableState,
  TspSourceLine,
  TspStateNotice,
  TspStatusBadge,
  tspStatusLabel,
  type TspView,
} from './tsp-panel-state'
import styles from './screener.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

type RunMode = 'preset' | 'custom' | 'cache'

const MODES: { key: RunMode; label: string }[] = [
  { key: 'preset', label: '内置策略' },
  { key: 'custom', label: '自定义条件' },
  { key: 'cache', label: '缓存结果' },
]

/** 上游单次最多回 2000 条命中；渲染有界，剩余条数显式告知而不是静默截断。 */
const MAX_VISIBLE_HITS = 200

function parseConditions(input: string): string[] {
  return input
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

export function ScreenerPanel({
  symbol,
  onSelect,
  onClose,
}: {
  /** 当前主组交易品种；A 股门控的输入。 */
  symbol: string
  onSelect: (symbol: string) => void
  onClose?: () => void
}) {
  const [mode, setMode] = useState<RunMode>('preset')
  const [strategies, setStrategies] = useState<TspResult<TspScreenerStrategy> | null>(null)
  const [cacheSummary, setCacheSummary] = useState<TspResult<TspScreenerCacheEntry> | null>(null)
  const [strategy, setStrategy] = useState('')
  const [cacheStrategy, setCacheStrategy] = useState('')
  const [conditions, setConditions] = useState('')
  const [hits, setHits] = useState<TspResult<TspScreenerHit> | null>(null)
  /** 与已展示的这批结果绑定的截止时间（读缓存结果时来自缓存概览），不随下拉框改动。 */
  const [resultAsOf, setResultAsOf] = useState<string | undefined>(undefined)
  const [lastRun, setLastRun] = useState<RunMode | null>(null)
  const [running, setRunning] = useState(false)
  const [retryKey, setRetryKey] = useState(0)
  // A 股门控：只有沪、深、北交易品种适用本面板；其余显式「不适用」，不读 TSP、不回落 fixture。
  const applicable = isAShareInstrumentCode(symbol)
  const client = useMemo(() => createDataManagementHttpClient({ fetcher: globalThis.fetch.bind(globalThis) }), [])

  // 清单读只在门控通过后发起；「读取中」由清单信封是否已到达派生，避免在 effect 里同步 setState。
  const catalogLoading = applicable && strategies === null

  useEffect(() => {
    if (!applicable) return
    let cancelled = false
    void (async () => {
      const [strategyResult, cacheResult] = await Promise.all([
        client.listScreenerStrategies(),
        client.getScreenerCacheSummary(),
      ])
      if (cancelled) return
      setStrategies(strategyResult)
      setCacheSummary(cacheResult)
      setStrategy((current) => (current === '' ? strategyResult.records[0]?.id ?? '' : current))
      setCacheStrategy((current) => (current === '' ? cacheResult.records[0]?.strategy ?? '' : current))
    })()
    return () => {
      cancelled = true
    }
  }, [applicable, client, retryKey])

  const parsedConditions = useMemo(() => parseConditions(conditions), [conditions])

  const run = useCallback(
    async (nextRun: RunMode) => {
      setRunning(true)
      setLastRun(nextRun)
      const result =
        nextRun === 'preset'
          ? await client.runScreenerStrategy({ strategy })
          : nextRun === 'custom'
            ? await client.runScreenerConditions({ conditions: parsedConditions })
            : await client.getCachedScreenerResult(cacheStrategy)
      setHits(result)
      setResultAsOf(
        nextRun === 'cache'
          ? cacheSummary?.records.find((entry) => entry.strategy === cacheStrategy)?.asOf ?? '未知'
          : undefined,
      )
      setRunning(false)
    },
    [cacheStrategy, cacheSummary, client, parsedConditions, strategy],
  )

  const loading = catalogLoading || running
  // 运行前面板的数据状态就是策略清单本身：清单坏了同样是显式错误态，不是空结果。
  const view: TspView | null = hits ?? strategies
  const noticeLabel = hits === null ? '选股策略清单' : '选股结果'
  const visibleHits = hits === null ? [] : hits.records.slice(0, MAX_VISIBLE_HITS)
  const hiddenHits = hits === null ? 0 : hits.records.length - visibleHits.length
  const showTable = hits !== null && (hits.status === 'ok' || hits.status === 'partial')
  const label = applicable ? tspStatusLabel(view, loading) : '不适用'
  const badge = <TspStatusBadge status={applicable ? view?.status ?? 'error' : 'error'} label={label} />
  const countHint = hits === null ? 'TSP · A 股选股' : `${hits.records.length} 命中`

  if (!applicable) {
    return (
      <PanelShell
        icon="filter_alt"
        title="筛选器 SCR"
        hint="TSP · A 股选股"
        onClose={onClose}
        bodyClassName="screener-body"
        headerExtra={badge}
      >
        <TspNotApplicableState symbol={symbol} scope="A 股选股数据" />
      </PanelShell>
    )
  }

  return (
    <PanelShell
      icon="filter_alt"
      title="筛选器 SCR"
      hint={countHint}
      onClose={onClose}
      bodyClassName="screener-body"
      headerExtra={badge}
    >
      <div className="screener-filters no-drag" role="group" aria-label="选股方式">
        {MODES.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={mode === item.key}
            className={`chip-btn md-typescale-label-medium ${mode === item.key ? 'chip-active' : ''}`}
            onClick={() => setMode(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className={`${styles.controls} no-drag`}>
        {mode === 'preset' && (
          <>
            <select
              aria-label="内置选股策略"
              value={strategy}
              onChange={(event) => setStrategy(event.target.value)}
              disabled={strategies === null || strategies.records.length === 0}
            >
              {strategies?.records.map((item) => (
                <option key={item.id} value={item.id} title={item.description}>
                  {item.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="md-button md-button-tonal"
              disabled={strategy === '' || running}
              onClick={() => void run('preset')}
            >
              运行策略
            </button>
          </>
        )}
        {mode === 'custom' && (
          <>
            <textarea
              aria-label="自定义筛选条件"
              rows={2}
              value={conditions}
              placeholder="每行一个条件，例如 close > ma20"
              onChange={(event) => setConditions(event.target.value)}
            />
            <button
              type="button"
              className="md-button md-button-tonal"
              disabled={parsedConditions.length === 0 || running}
              onClick={() => void run('custom')}
            >
              运行条件
            </button>
          </>
        )}
        {mode === 'cache' && (
          <>
            <select
              aria-label="缓存选股策略"
              value={cacheStrategy}
              onChange={(event) => setCacheStrategy(event.target.value)}
              disabled={cacheSummary === null || cacheSummary.records.length === 0}
            >
              {cacheSummary?.records.map((entry) => (
                <option key={entry.strategy} value={entry.strategy}>
                  {entry.strategy} · {entry.total} 只
                </option>
              ))}
            </select>
            <button
              type="button"
              className="md-button md-button-tonal"
              disabled={cacheStrategy === '' || running}
              onClick={() => void run('cache')}
            >
              读取缓存结果
            </button>
          </>
        )}
      </div>

      {view !== null && <TspSourceLine view={view} asOf={resultAsOf} />}

      <TspStateNotice
        view={view}
        loading={loading}
        label={noticeLabel}
        emptyHint={hits === null ? 'TSP 未提供内置选股策略' : '没有符合条件的标的'}
        onRetry={() => {
          if (lastRun === null) {
            setStrategies(null)
            setCacheSummary(null)
            setRetryKey((key) => key + 1)
            return
          }
          void run(lastRun)
        }}
      />

      {!loading && hits === null && view?.status !== 'error' && view?.status !== 'empty' && (
        <div className={styles.idle} role="status">
          选择内置策略或输入自定义条件后运行；也可读取 TSP 已缓存的结果。
        </div>
      )}

      {showTable && (
        <div className="screener-scroll">
          <table className="data-table">
            <thead>
              <tr className="md-typescale-label-medium">
                <th scope="col">代码</th>
                <th scope="col" className="num">现价</th>
                <th scope="col" className="num">涨跌%</th>
                <th scope="col" className="num">评分</th>
                <th scope="col" className="num">交易日</th>
              </tr>
            </thead>
            <tbody>
              {visibleHits.map((hit) => (
                <tr
                  key={hit.symbol}
                  tabIndex={0}
                  title={`切换主组至 ${hit.symbol}`}
                  onClick={() => onSelect(hit.symbol)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') onSelect(hit.symbol)
                  }}
                >
                  <td>
                    <span className="cell-symbol md-typescale-label-large">{hit.symbol}</span>
                    {hit.name !== undefined && <span className="cell-name md-typescale-body-small">{hit.name}</span>}
                  </td>
                  <td className="num md-typescale-body-medium">{hit.close === undefined ? '—' : fmtPrice(hit.close)}</td>
                  <td
                    className={`num md-typescale-body-medium ${
                      hit.changePct === undefined ? '' : hit.changePct >= 0 ? 'value-up' : 'value-down'
                    }`}
                  >
                    {hit.changePct === undefined ? '—' : fmtPct(hit.changePct * 100)}
                  </td>
                  <td className="num md-typescale-body-small">{hit.score === undefined ? '—' : hit.score}</td>
                  <td className="num md-typescale-body-small">{hit.date ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {hiddenHits > 0 && (
            <p className={styles.overflow} role="status">
              还有 {hiddenHits} 只未显示，请收紧筛选条件。
            </p>
          )}
        </div>
      )}
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const SCREENER_SPEC: PanelSpec<'screener'> = {
  type: 'screener',
  component: ScreenerPanel,
  meta: {
    label: '筛选器',
    icon: 'filter_alt',
    w: 4,
    h: 9,
    minW: 3,
    minH: 6,
    lane: { tier: 'SLOW', transport: 'query', mode: 'PARTIAL' },
  },
  commands: ['SCR'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
