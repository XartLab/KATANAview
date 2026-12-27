// SPDX-License-Identifier: AGPL-3.0-only
import '../../styles/risk-board.css'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo } from 'react'
import { Led } from '../../ui/Led'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { LedgerFrame, NoAccountsHint } from '../ledger-tables/LedgerFrame'
import { useRiskViews } from '../ledger-tables/use-risk-views'
import { RiskCellBox } from './RiskCellBox'
import { riskBoard } from './risk-board-model'
import type { MandateWhatIfResult } from '@katanaview/rfq-core'
import {
  RfqAccountRailCard,
  RfqMandateWhatIfCard,
  RfqOptionsGreeksStrip,
  RfqPnlAttributionCard,
  RfqSettlementCreditPanel,
  type RfqAccountRailCardProps,
  type RfqOptionsGreeksStripProps,
  type RfqPnlAttributionCardProps,
  type RfqSettlementCreditPanelProps,
} from '../kit/rfq'

// 风险看板（目录「量化」组，设计卡 RiskBoard，#338，决策记录 0021）：每条限额一格，越限的、接近的排前面；底行写交易锁和各账户被限额锁住的情况。
// 只显示，不下锁、不改限额：限额在「表格 › 风险管理」里设，检查和下锁在执行网关里。当前值用最新价算，标「估算」。

export function RiskBoardBody({
  ctx,
  mandateWhatIf,
  showMandateChart,
  optionsGreeks,
  pnlAttribution,
  settlementCredit,
  accountRail,
}: {
  ctx: PanelContext
  mandateWhatIf?: MandateWhatIfResult | null
  showMandateChart?: boolean
  optionsGreeks?: RfqOptionsGreeksStripProps | null
  pnlAttribution?: RfqPnlAttributionCardProps | null
  settlementCredit?: RfqSettlementCreditPanelProps | null
  accountRail?: RfqAccountRailCardProps | null
}) {
  return (
    <LedgerFrame ctx={ctx}>
      <RiskBoardContent />
      {mandateWhatIf && <RfqMandateWhatIfCard result={mandateWhatIf} showChart={showMandateChart} />}
      {optionsGreeks && <RfqOptionsGreeksStrip {...optionsGreeks} />}
      {pnlAttribution && <RfqPnlAttributionCard {...pnlAttribution} />}
      {settlementCredit && <RfqSettlementCreditPanel {...settlementCredit} />}
      {accountRail && <RfqAccountRailCard {...accountRail} />}
    </LedgerFrame>
  )
}

function RiskBoardContent() {
  const { t } = useLingui()
  const host = usePanelHost()
  const { accounts, views, codes } = useRiskViews()
  const globalLock = useSelector(host.execution.store, (state) => state.locked)
  useSelector(host.execution.store, (state) => state.version)
  const unreadable = host.execution.risk.status() === 'unreadable'
  const board = useMemo(() => riskBoard(accounts, views, codes), [accounts, views, codes])
  if (accounts.length === 0) return <NoAccountsHint />
  return (
    <div className="kc-rb">
      {unreadable && (
        <p className="kc-lt-note is-warn" role="alert">
          {t`风控设置读不出来：不会悄悄当作没有限额。到「表格 › 风险管理」里重置。`}
        </p>
      )}
      {board.cells.length === 0 ? (
        <PanelState title={t`还没有限额`}>
          <p>{t`到「表格 › 风险管理」里给账户设日亏、日盈、连亏、笔数、敞口或集中度限额，这里就会出现对应的格子。`}</p>
        </PanelState>
      ) : (
        <ul className="kc-rb-grid" aria-label={t`限额`}>
          {board.cells.map((cell) => (
            <RiskCellBox key={cell.key} cell={cell} />
          ))}
        </ul>
      )}
      <footer className="kc-rb-bottom">
        <span className="kc-rb-lockline">
          <Led state={globalLock ? 'danger' : 'off'} label={globalLock ? t`交易锁已锁` : t`交易锁未锁`} />
          {globalLock ? t`交易锁：已锁定，只许减仓` : t`交易锁：未锁`}
        </span>
        {board.locks.map((lock) => (
          <span key={lock.code} className="kc-rb-lockline is-risk" role="status">
            <Led state="danger" label={t`账户被限额锁住`} />
            {t`${lock.code} 账户${lock.text}`}
          </span>
        ))}
        <span>
          {t`越限 ${board.breached} · 接近 ${board.near}`}
          {board.hidden > 0 && t` · ${plural(board.hidden, { other: '另有 # 条没显示' })}`}
        </span>
        <button type="button" className="kc-rb-link" onClick={() => host.showPanel('riskManager')}>
          {t`在风险管理里设置限额`}
        </button>
      </footer>
    </div>
  )
}
