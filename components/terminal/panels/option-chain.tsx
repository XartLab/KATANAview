'use client'

import { useMemo } from 'react'
import { DataTable, type ColumnDef } from '../primitives'
import { fmtPrice, type Quote } from '@/lib/market-data'
import { generateOptionChain, type OptionRow } from '@/lib/terminal-data'

import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

export function OptionChainPanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const chain = useMemo(
    () => generateOptionChain(quote.symbol, quote.price),
    [quote.symbol, quote.price],
  )

  // 期权链列定义：固定 8 列（call 4 + strike + put 3）。所有列为数值列右对齐。
  // 期权语义里 Δ 的颜色编码：callDelta 走 value-up（多头方向），putDelta 走 value-down
  // （空头方向），与迁移前的 `value-up` / `value-down` class 着色完全一致（D-004：涨跌色恒
  // 由主题变量决定，此处 `value-up`/`value-down` class 已转发到 --term-up/--term-down）。
  const columns = useMemo<ColumnDef<OptionRow>[]>(
    () => [
      { id: 'call-iv', accessorKey: 'callIv', header: 'IV',
        meta: { numeric: true },
        cell: (info) => `${(info.getValue<number>() * 100).toFixed(1)}%` },
      { id: 'call-delta', accessorKey: 'callDelta', header: 'Δ',
        meta: { numeric: true },
        cell: (info) => <span className="value-up">{info.getValue<number>().toFixed(2)}</span> },
      { id: 'call-gamma', accessorKey: 'callGamma', header: 'Γ',
        meta: { numeric: true },
        cell: (info) => info.getValue<number>().toFixed(3) },
      { id: 'call-oi', accessorKey: 'callOi', header: '持仓量',
        meta: { numeric: true },
        cell: (info) => info.getValue<number>().toLocaleString('en-US') },
      { id: 'strike', accessorKey: 'strike', header: '行权价',
        meta: { numeric: true },
        cell: (info) => <span className="strike-col md-typescale-label-medium">{fmtPrice(info.getValue<number>())}</span> },
      { id: 'put-delta', accessorKey: 'putDelta', header: 'P.Δ',
        meta: { numeric: true },
        cell: (info) => <span className="value-down">{info.getValue<number>().toFixed(2)}</span> },
      { id: 'put-iv', accessorKey: 'putIv', header: 'P.IV',
        meta: { numeric: true },
        cell: (info) => `${(info.getValue<number>() * 100).toFixed(1)}%` },
      { id: 'put-oi', accessorKey: 'putOi', header: 'P.持仓',
        meta: { numeric: true },
        cell: (info) => info.getValue<number>().toLocaleString('en-US') },
    ],
    [],
  )

  return (
    <PanelShell
      icon="account_tree"
      title={`期权链 · ${quote.symbol}`}
      hint="21DTE · 确定性演示"
      status="SYNTHETIC FIXTURE"
      onClose={onClose}
      bodyClassName="options-body"
    >
      <div className="options-scroll">
        <DataTable<OptionRow>
          columns={columns}
          rows={chain}
          dense
          caption={`期权链行权价档位（${quote.symbol}）`}
          emptyLabel="暂无期权链数据"
          getRowClassName={(row) => (row.itmCall ? 'opt-itm' : undefined)}
        />
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const OPTION_CHAIN_SPEC: PanelSpec<'options'> = {
  type: 'options',
  component: OptionChainPanel,
  meta: {
    label: '期权链',
    icon: 'account_tree',
    w: 5,
    h: 10,
    minW: 4,
    minH: 6,
    lane: { tier: 'SLOW', transport: 'local', mode: 'FIXTURE' },
  },
  commands: ['OMON', 'OPT'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
