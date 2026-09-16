'use client'

// PanelType: 'rotation'
// PANEL_META: { label: '板块轮动', icon: 'scatter_plot', w: 5, h: 11, minW: 4, minH: 8 }
// command: 'RRG' | 'RPS'
// category: 分析
// A 股独有：只读 TSP 的 RPS 轮动矩阵；非 A 股交易品种显式不适用，且永不回落本地 fixture。

import { useEffect, useMemo, useState } from 'react'
import { createDataManagementHttpClient } from '@/lib/data-management-client'
import {
  isAShareInstrumentCode,
  isTspRotationResult,
  TSP_ROTATION_SOURCE,
  type TspRotationResult,
  type TspSectorKind,
} from '@/lib/tsp-market-flow'
import { PanelShell } from '../panel-shell'
import styles from './sector-rotation.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

/** 矩阵横向最多展示的交易日列数；更早的列只在提示里计数。 */
const MAX_COLUMNS = 8
/** 矩阵纵向最多展示的排名位次。 */
const MAX_ROWS = 12
const DAY_OPTIONS = [7, 12, 20, 30] as const
const LEVEL_OPTIONS = [1, 2, 3] as const

const ERROR_RESULT: TspRotationResult = {
  records: [],
  fetchedAt: null,
  source: TSP_ROTATION_SOURCE,
  status: 'error',
  dropped: 0,
}

function statusLabel(result: TspRotationResult | null, loading: boolean): string {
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

/** `ranking[].value` 是涨幅小数（0.0113 = 1.13%）。 */
function formatChange(value: number): string {
  const percent = value * 100
  return `${percent > 0 ? '+' : ''}${percent.toFixed(2)}%`
}

function changeClass(value: number): string {
  if (value > 0) return 'value-up'
  if (value < 0) return 'value-down'
  return ''
}

export function SectorRotationPanel({
  symbol,
  onClose,
}: {
  /** 当前主组交易品种；A 股门控的输入。 */
  symbol: string
  onClose?: () => void
}) {
  const [kind, setKind] = useState<TspSectorKind>('concept')
  const [days, setDays] = useState(12)
  const [level, setLevel] = useState(1)
  const [retryKey, setRetryKey] = useState(0)
  // 已完成的读取按参数指纹保存：参数一变（含重试）指纹即失效，读取中状态由此派生，不在 effect 里同步 setState。
  const [loaded, setLoaded] = useState<{ key: string; result: TspRotationResult } | null>(null)
  // 客户端在组件内构造：面板只经过统一代理边界读 TSP，不自己拼上游 URL。
  const client = useMemo(() => createDataManagementHttpClient(), [])
  // A 股门控：只有沪、深、北交易品种适用本面板；其余显式「不适用」，不读 TSP、不回落 fixture。
  const applicable = isAShareInstrumentCode(symbol)
  const requestKey = `${kind}|${days}|${kind === 'industry' ? level : '-'}|${retryKey}`
  const result = loaded?.key === requestKey ? loaded.result : null
  const loading = result === null

  useEffect(() => {
    if (!applicable) return
    // client 的信封读不接受 signal，改用 cancelled 守卫：卸载或参数变更后不再 setState。
    let cancelled = false
    client
      .getRotationMatrix({ kind, days, ...(kind === 'industry' ? { level } : {}) })
      .then((envelope) => {
        if (cancelled) return
        setLoaded({ key: requestKey, result: isTspRotationResult(envelope) ? envelope : ERROR_RESULT })
      })
      .catch(() => {
        if (!cancelled) setLoaded({ key: requestKey, result: ERROR_RESULT })
      })
    return () => {
      cancelled = true
    }
  }, [applicable, client, kind, days, level, requestKey])

  const records = result?.records ?? []
  const columns = records.slice(0, MAX_COLUMNS)

  // 每列的名称 → 位次索引，用来识别「接力」：同一名称相对上一交易日前进了位次。
  const rankIndexByColumn = useMemo(
    () =>
      records.map((column) => {
        const map = new Map<string, number>()
        column.ranking.forEach((entry, index) => {
          if (!map.has(entry.name)) map.set(entry.name, index)
        })
        return map
      }),
    [records],
  )

  const rowCount = Math.min(
    MAX_ROWS,
    columns.reduce((max, column) => Math.max(max, column.ranking.length), 0),
  )

  const currentResult = result ?? ERROR_RESULT
  const label = applicable ? statusLabel(result, loading) : '不适用'
  // 读取中用中性徽章：显式错误态才染红，避免把「还没读完」呈现成失败。
  const badgeStatus = applicable ? (loading ? 'empty' : currentResult.status) : 'error'

  // 非 A 股交易品种：只渲染显式「不适用」，不展示工具栏、来源行或任何矩阵。
  if (!applicable) {
    return (
      <PanelShell
        icon="scatter_plot"
        title="板块轮动"
        hint="TSP · RPS 轮动"
        onClose={onClose}
        bodyClassName={styles.body}
        headerExtra={<span className={`${styles.statusBadge} ${styles['status-error']}`}>{label}</span>}
      >
        <div className={styles.state} role="status">
          <strong>不适用于当前交易品种</strong>
          <span>
            {symbol.trim() || '—'} 不属于 A 股（沪、深、北）；本面板只读 TSP 的 A 股轮动研究数据，未显示本地 fixture。
          </span>
        </div>
      </PanelShell>
    )
  }

  return (
    <PanelShell
      icon="scatter_plot"
      title="板块轮动"
      hint="TSP · RPS 轮动"
      onClose={onClose}
      bodyClassName={styles.body}
      headerExtra={<span className={`${styles.statusBadge} ${styles[`status-${badgeStatus}`]}`}>{label}</span>}
    >
      <div className={`${styles.toolbar} no-drag`}>
        <label className={styles.field}>
          <span>维度</span>
          <select
            value={kind}
            onChange={(event) => setKind(event.target.value as TspSectorKind)}
            aria-label="轮动维度"
          >
            <option value="concept">概念</option>
            <option value="industry">行业</option>
          </select>
        </label>
        <label className={styles.field}>
          <span>回看</span>
          <select value={days} onChange={(event) => setDays(Number(event.target.value))} aria-label="回看天数">
            {DAY_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option} 日
              </option>
            ))}
          </select>
        </label>
        {kind === 'industry' && (
          <label className={styles.field}>
            <span>层级</span>
            <select value={level} onChange={(event) => setLevel(Number(event.target.value))} aria-label="行业层级">
              {LEVEL_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option} 级
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className={styles.sourceLine}>
        <span>{currentResult.source}</span>
        <span>
          最新交易日 {columns[0]?.date ?? '—'} · 共 {records.length} 列
        </span>
        <span>更新于 {formatFetchedAt(currentResult.fetchedAt)}</span>
      </div>

      {loading && <div className={styles.state}>正在读取 TSP 轮动矩阵…</div>}
      {!loading && currentResult.status === 'error' && (
        <div className={styles.state} role="alert">
          <strong>轮动矩阵数据暂不可用</strong>
          <span>未显示本地 fixture，数据源恢复后可重新读取。</span>
          <button
            type="button"
            className="md-button md-button-tonal"
            onClick={() => setRetryKey((key) => key + 1)}
          >
            重试
          </button>
        </div>
      )}
      {!loading && currentResult.status === 'empty' && <div className={styles.state}>暂无轮动数据</div>}
      {!loading && currentResult.status === 'partial' && (
        <div className={styles.warning} role="status">
          {currentResult.warning ?? '部分记录无效，已丢弃非法记录'}
        </div>
      )}
      {!loading && currentResult.status !== 'error' && currentResult.status !== 'empty' && (
        <>
          <div className={styles.scroll}>
            <table className="data-table">
              <thead>
                <tr className="md-typescale-label-small">
                  <th scope="col">位次</th>
                  {columns.map((column) => (
                    <th key={column.date} scope="col">
                      {column.date}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: rowCount }, (_, row) => (
                  <tr key={row}>
                    <th scope="row" className={styles.rankCell}>
                      {row + 1}
                    </th>
                    {columns.map((column, columnIndex) => {
                      const entry = column.ranking[row]
                      if (!entry) {
                        return (
                          <td key={column.date} className={styles.emptyCell}>
                            —
                          </td>
                        )
                      }
                      // 接力信号：同一名称相对上一交易日前进了位次，说明这个方向正在被接力。
                      const previousRank = rankIndexByColumn[columnIndex + 1]?.get(entry.name)
                      const advanced = previousRank !== undefined && previousRank > row
                      return (
                        <td key={column.date}>
                          <span className={styles.cell}>
                            <span className={styles.cellName}>{entry.name}</span>
                            <span className={`${styles.cellValue} ${changeClass(entry.value)}`}>
                              {formatChange(entry.value)}
                            </span>
                            {advanced && (
                              <span
                                className={styles.relay}
                                title={`接力上升：较 ${records[columnIndex + 1]?.date ?? '上一交易日'} 前进 ${
                                  (previousRank ?? row) - row
                                } 位`}
                              >
                                ↑
                              </span>
                            )}
                          </span>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {records.length > columns.length && (
            <div className={styles.overflow}>还有 {records.length - columns.length} 列更早的交易日未展示</div>
          )}
        </>
      )}
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const SECTOR_ROTATION_SPEC: PanelSpec<'rotation'> = {
  type: 'rotation',
  component: SectorRotationPanel,
  meta: {
    label: '板块轮动',
    icon: 'scatter_plot',
    w: 5,
    h: 11,
    minW: 4,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'query', mode: 'PARTIAL' },
  },
  commands: ['RRG', 'RPS'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
