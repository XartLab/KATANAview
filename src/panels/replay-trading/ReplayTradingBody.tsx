// SPDX-License-Identifier: AGPL-3.0-only
import '../../styles/journal.css'
import '../../styles/replay-trading.css'
import { useLingui } from '@lingui/react/macro'
import { usePanelHost } from '../kit/host'
import { manualTradingBlocked, manualTradingText } from '../kit/manual-trading'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { useTrading } from '../kit/use-trading'
import { LedgerFrame } from '../ledger-tables/LedgerFrame'
import { PausedList } from './PausedList'
import { SessionView } from './SessionView'
import { SetupForm } from './SetupForm'

// 回放交易面板主体（#253，照 TradingView 的 Replay Trading 面板，2026-10-11 读自帮助中心 support/solutions/43000691889）：
// 没在回放：说怎么开始；在回放、还没开账户：先设初始资金、币种、佣金再开始；开了账户：概览、绩效、交易分析、风险比率、交易列表五个页签。
// 数据全从台账来（成交由 Execution Gateway 写进回放账户，决策记录 0016），报告的统计跟交易日志同一套（ledger/replay-report.ts）。

export function ReplayTradingBody({ ctx }: { ctx: PanelContext }) {
  return (
    <LedgerFrame ctx={ctx}>
      <ReplayTradingContent ctx={ctx} />
    </LedgerFrame>
  )
}

function ReplayTradingContent({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const trading = useTrading(host)
  const paused = host.execution.pausedReplayAccounts()
  if (trading.account) return <SessionView ctx={ctx} trading={trading} account={trading.account} />
  if (!trading.replaying)
    return (
      <div className="kc-rt">
        <PanelState tag={t`未回放`} title={t`没有在回放`}>
          <p>
            {t`在图表上按回放按钮，点一根 K 线作为起点；回到这里设好初始资金和佣金，就可以边回放边下单。成交都记进交易日志（来源：回放），可以复盘。`}
          </p>
        </PanelState>
        <PausedList accounts={paused} replaying={false} />
      </div>
    )
  // A 股回放只看（#2396）：公开数据没有逐笔、网关也不收 A 股手动单，不给开账户的表单
  if (manualTradingBlocked(trading.instrument))
    return (
      <div className="kc-rt">
        <PanelState tag={t`只看`} title={manualTradingText()}>
          <p>
            {t`A 股回放按 K 线一根一根走，没有逐笔，只看行情与盘面，不开回放账户、不下单。要练下单，换加密货币的品种回放。`}
          </p>
        </PanelState>
        <PausedList accounts={paused} replaying />
      </div>
    )
  return (
    <div className="kc-rt">
      <SetupForm ctx={ctx} trading={trading} />
      <PausedList accounts={paused} replaying />
    </div>
  )
}
