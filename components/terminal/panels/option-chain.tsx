'use client'

import { useMemo } from 'react'
import { fmtPrice, type Quote } from '@/lib/market-data'
import { generateOptionChain } from '@/lib/terminal-data'
import { PanelShell } from '../panel-shell'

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
      hint="21DTE · 实时希腊值"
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
            {chain.map((row) => (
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
