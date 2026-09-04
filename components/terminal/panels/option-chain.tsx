'use client'

import { useMemo } from 'react'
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
        <table className="data-table options-table">
          <thead>
            <tr className="md-typescale-label-small">
              <th scope="col" className="num">IV</th>
              <th scope="col" className="num">Δ</th>
              <th scope="col" className="num">Γ</th>
              <th scope="col" className="num">持仓量</th>
              <th scope="col" className="num strike-col">行权价</th>
              <th scope="col" className="num">P.Δ</th>
              <th scope="col" className="num">P.IV</th>
              <th scope="col" className="num">P.持仓</th>
            </tr>
          </thead>
          <tbody>
            {chain.map((row: OptionRow) => (
              <tr key={row.strike} className={row.itmCall ? 'opt-itm' : undefined}>
                <td className="num md-typescale-body-small">
                  {(row.callIv * 100).toFixed(1)}%
                </td>
                <td className="num md-typescale-body-small value-up">
                  {row.callDelta.toFixed(2)}
                </td>
                <td className="num md-typescale-body-small">
                  {row.callGamma.toFixed(3)}
                </td>
                <td className="num md-typescale-body-small">
                  {row.callOi.toLocaleString('en-US')}
                </td>
                <td className="num strike-col md-typescale-label-medium">
                  {fmtPrice(row.strike)}
                </td>
                <td className="num md-typescale-body-small value-down">
                  {row.putDelta.toFixed(2)}
                </td>
                <td className="num md-typescale-body-small">
                  {(row.putIv * 100).toFixed(1)}%
                </td>
                <td className="num md-typescale-body-small">
                  {row.putOi.toLocaleString('en-US')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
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
