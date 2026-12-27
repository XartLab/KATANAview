// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { type EngineException } from '@katanaview/market/wire/engine'

export const isDrawdownStop = (row: EngineException) => row.kind === 'account_drawdown_stop'

/** 一张例外单写给人看的部分，话和数照引擎给的写；读不到的百分数照实说，不推算。 */
export function ExceptionFacts({ row }: { row: EngineException }) {
  const { t } = useLingui()
  const pct = (value: string | null) => (value === null ? t`读不到` : `${value}%`)
  const drawdown = pct(row.drawdown_pct)
  const stop = pct(row.stop_pct)
  const next = pct(row.next_stop_pct)
  const market = row.market === '*' ? t`全部市场` : row.market
  const title = isDrawdownStop(row) ? t`账户回撤停止` : row.kind
  // 还差什么写着时就写它（回撤停止单解不了时它和确认文字是同一句，只写一次）。
  const said = row.missing ?? row.releases
  return (
    <>
      <strong>{market ? `${title} · ${market}` : title}</strong>
      <p>{row.why}</p>
      {isDrawdownStop(row) && <p>{t`当前回撤 ${drawdown} · 停止线 ${stop} · 下一条停止线 ${next}`}</p>}
      <p>{said || t`引擎没有说原因`}</p>
    </>
  )
}
