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
  // 别的种类的代号对用户没意义，发生了什么看引擎那句 why。
  // 快照行眼下只有市场，没有策略号和账户名（引擎以后补上时接在标题这里）：读不到就说读不到，不猜。
  const title = isDrawdownStop(row) ? t`账户回撤停止` : t`挡住开仓`
  const where = market || t`读不到是哪个市场`
  // 还差什么写着时就写它（回撤停止单解不了时它和确认文字是同一句，只写一次）。
  const said = row.missing ?? row.releases
  const todo = row.todo
  const step =
    !todo || isDrawdownStop(row)
      ? null
      : row.action === 'venue'
        ? t`先到交易所处理：${todo}`
        : row.action === 'auto'
          ? t`不用点，引擎确认恢复后自己关：${todo}`
          : t`要做：${todo}`
  return (
    <>
      <strong>{`${title} · ${where}`}</strong>
      <p>{row.why}</p>
      {isDrawdownStop(row) && <p>{t`当前回撤 ${drawdown} · 停止线 ${stop} · 下一条停止线 ${next}`}</p>}
      {step && <p>{step}</p>}
      <p>{said || t`引擎没有说原因`}</p>
    </>
  )
}
