'use client'

/**
 * 财务面板：TSP 财务数据的消费端（核心指标 / 利润表 / 资产负债 / 现金流 / 股本）。
 * 数据经 lib/data-management-client.ts 的唯一客户端边界 + /api/data-management 代理，
 * 面板层不自己 fetch 上游、不回落 fixture。
 *
 * 行内字段 schema 在 TSP 侧未核实（见 lib/tsp-market-flow.ts 顶部说明），上游按标量行透传，
 * 因此本面板按「上游给什么列就渲染什么列」的方式展示，不假设科目名、不假设单位、不推导趋势图——
 * 一个凭猜测标注单位的报表比一张诚实的原样表危害大。
 */

import { useEffect, useMemo, useState } from 'react'
import { createDataManagementHttpClient } from '@/lib/data-management-client'
import { type Quote } from '@/lib/market-data'
import {
  isAShareInstrumentCode,
  TSP_FINANCIAL_TABLES,
  type TspFinancialTable,
  type TspScalarRow,
} from '@/lib/tsp-market-flow'
import type { TspResult } from '@/lib/tsp-envelope'
import { PanelShell } from '../panel-shell'
import {
  TspNotApplicableState,
  TspSourceLine,
  TspStateNotice,
  TspStatusBadge,
  tspStatusLabel,
} from './tsp-panel-state'
import styles from './financials.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

const TABLE_LABELS: Record<TspFinancialTable, string> = {
  metrics: '核心指标',
  income: '利润表',
  'balance-sheet': '资产负债',
  'cash-flow': '现金流',
  shares: '股本',
}

/** 渲染有界：列取各行字段的并集，超出部分显式告知而不是静默丢列。 */
const MAX_COLUMNS = 16
const MAX_ROWS = 60

function formatCell(value: string | number | boolean | undefined): string {
  if (value === undefined) return '—'
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'number') return value.toLocaleString('zh-CN', { maximumFractionDigits: 4 })
  return value
}

export function FinancialsPanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const [table, setTable] = useState<TspFinancialTable>('metrics')
  const [result, setResult] = useState<TspResult<TspScalarRow> | null>(null)
  const [retryKey, setRetryKey] = useState(0)
  // A 股门控：只有沪、深、北交易品种适用本面板；其余显式「不适用」，不读 TSP、不回落 fixture。
  const applicable = isAShareInstrumentCode(quote.symbol)
  const client = useMemo(() => createDataManagementHttpClient({ fetcher: globalThis.fetch.bind(globalThis) }), [])
  const loading = applicable && result === null

  useEffect(() => {
    if (!applicable) return
    let cancelled = false
    void (async () => {
      const financials = await client.getFinancials({ symbol: quote.symbol, table })
      if (!cancelled) setResult(financials)
    })()
    return () => {
      cancelled = true
    }
  }, [applicable, client, quote.symbol, retryKey, table])

  const rows = useMemo(() => (result === null ? [] : result.records.slice(0, MAX_ROWS)), [result])
  const { columns, hiddenColumns } = useMemo(() => {
    const names: string[] = []
    let hidden = 0
    for (const row of rows) {
      for (const key of Object.keys(row)) {
        if (names.includes(key)) continue
        if (names.length >= MAX_COLUMNS) hidden += 1
        else names.push(key)
      }
    }
    return { columns: names, hiddenColumns: hidden }
  }, [rows])

  const label = applicable ? tspStatusLabel(result, loading) : '不适用'
  const badge = <TspStatusBadge status={applicable ? result?.status ?? 'error' : 'error'} label={label} />
  const showTable = result !== null && (result.status === 'ok' || result.status === 'partial') && columns.length > 0

  if (!applicable) {
    return (
      <PanelShell
        icon="account_balance"
        title={`财务报表 · ${quote.symbol}`}
        hint={quote.name}
        onClose={onClose}
        bodyClassName="chart-body"
        headerExtra={badge}
      >
        <TspNotApplicableState symbol={quote.symbol} scope="A 股财务数据" />
      </PanelShell>
    )
  }

  return (
    <PanelShell
      icon="account_balance"
      title={`财务报表 · ${quote.symbol}`}
      hint={quote.name}
      onClose={onClose}
      bodyClassName="chart-body"
      headerExtra={badge}
    >
      <div className={`${styles.tabRow} no-drag`} role="group" aria-label="财务数据表">
        {TSP_FINANCIAL_TABLES.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={table === key}
            className={`chip-btn md-typescale-label-medium ${table === key ? 'chip-active' : ''}`}
            onClick={() => {
              if (key === table) return
              setTable(key)
              setResult(null)
            }}
          >
            {TABLE_LABELS[key]}
          </button>
        ))}
      </div>

      {result !== null && <TspSourceLine view={result} />}

      <TspStateNotice
        view={result}
        loading={loading}
        label={`${TABLE_LABELS[table]}数据`}
        emptyHint={`TSP 未提供 ${quote.symbol} 的${TABLE_LABELS[table]}数据`}
        onRetry={() => {
          setResult(null)
          setRetryKey((key) => key + 1)
        }}
      />

      {showTable && (
        <div className="positions-scroll">
          <table className="data-table">
            <thead>
              <tr className="md-typescale-label-small">
                {columns.map((column) => (
                  <th key={column} scope="col" className="num">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>
                  {columns.map((column) => (
                    <td key={column} className="num md-typescale-body-small">
                      {formatCell(row[column])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {hiddenColumns > 0 && (
            <p className={styles.note} role="status">
              上游还返回了 {hiddenColumns} 个字段未显示。
            </p>
          )}
        </div>
      )}
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const FINANCIALS_SPEC: PanelSpec<'financials'> = {
  type: 'financials',
  component: FinancialsPanel,
  meta: {
    label: '财务报表',
    icon: 'account_balance',
    w: 6,
    h: 12,
    minW: 4,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'query', mode: 'PARTIAL' },
  },
  commands: ['FIN'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
