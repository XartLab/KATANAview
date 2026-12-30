// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { type EngineException } from '@katanaview/market/wire/engine'

export const isDrawdownStop = (row: EngineException) => row.kind === 'account_drawdown_stop'
/** 例外单队列文件读不出时引擎只发这一行：有哪些单子挡着开仓不知道，不是「没有」。 */
export const isQueueUnreadable = (row: EngineException) => row.kind === 'exception_queue_unreadable'

/** 一张例外单写给人看的部分，话和数照引擎给的写；读不到的百分数照实说，不推算。 */
export function ExceptionFacts({ row }: { row: EngineException }) {
  const { t } = useLingui()
  const pct = (value: string | null) => (value === null ? t`读不到` : `${value}%`)
  const drawdown = pct(row.drawdown_pct)
  const stop = pct(row.stop_pct)
  const next = pct(row.next_stop_pct)
  const market = row.market === '*' ? t`全部市场` : row.market
  // 别的种类的代号对用户没意义，发生了什么看引擎那句 why。
  // 标题写引擎给的实例和账户；两个都没给才写市场，市场也读不到就照实说，不猜。
  const title = isDrawdownStop(row) ? t`账户回撤停止` : t`挡住开仓`
  const account = isDrawdownStop(row) && row.account === 'daily' ? t`日终账户回撤闸` : row.account
  const where = [row.strategy_id, account].filter(Boolean).join(' · ') || market || t`读不到是哪个市场`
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
  // 它的 market 是 "*"、账户是节点的账户号，都说明不了哪张单子，标题里不写。
  if (isQueueUnreadable(row))
    return (
      <>
        <p className="kc-run-note is-danger" role="alert">
          <strong>{t`例外单读不到`}</strong> {t`现在有哪些单子挡着开仓不知道。`}
        </p>
        <p>{row.why}</p>
        {todo && <p>{t`要做：${todo}`}</p>}
      </>
    )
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
