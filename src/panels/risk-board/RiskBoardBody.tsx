import '../../styles/risk-board.css'
import { useSelector } from '@tanstack/react-store'
import { useMemo } from 'react'
import { Led } from '../../ui/Led'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { LedgerFrame, NoAccounts } from '../ledger-tables/LedgerFrame'
import { useRiskViews } from '../loss-limits/use-risk-views'
import { RiskCellBox } from './RiskCellBox'
import { riskBoard } from './risk-board-model'

// 风险看板（目录「量化」组，设计卡 RiskBoard，#338，决策记录 0021）：每条限额一格，越限的、接近的排前面；底行写交易锁和各账户被限额锁住的情况。
// 只显示，不下锁、不改限额：限额在「表格 › 风险管理」里设，检查和下锁在执行网关里。当前值用最新价算，标「估算」。

export function RiskBoardBody({ ctx }: { ctx: PanelContext }) {
  return (
    <LedgerFrame ctx={ctx}>
      <RiskBoardContent ctx={ctx} />
    </LedgerFrame>
  )
}

function RiskBoardContent({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const { accounts, views, codes } = useRiskViews()
  const globalLock = useSelector(host.execution.store, (state) => state.locked)
  useSelector(host.execution.store, (state) => state.version)
  const unreadable = host.execution.risk.status() === 'unreadable'
  const board = useMemo(() => riskBoard(accounts, views, codes), [accounts, views, codes])
  if (accounts.length === 0) return <NoAccounts ctx={ctx} />
  return (
    <div className="kc-rb">
      {unreadable && (
        <p className="kc-lt-note is-warn" role="alert">
          风控存储读不出来：限额当作读取失败，不会悄悄当作没有限额。到「表格 › 风险管理」里重置。
        </p>
      )}
      {board.cells.length === 0 ? (
        <PanelState tag="空" title="还没有限额">
          <p>到「表格 › 风险管理」里给账户设日亏、日盈、连亏、笔数、敞口或集中度限额，这里就会出现对应的格子。</p>
        </PanelState>
      ) : (
        <ul className="kc-rb-grid" aria-label="限额">
          {board.cells.map((cell) => (
            <RiskCellBox key={cell.key} cell={cell} />
          ))}
        </ul>
      )}
      <footer className="kc-rb-bottom">
        <span className="kc-rb-lockline">
          <Led state={globalLock ? 'danger' : 'off'} label={globalLock ? '交易锁已锁' : '交易锁未锁'} />
          交易锁：{globalLock ? '已锁定，连平仓和撤单也拦' : '未锁'}
        </span>
        {board.locks.map((lock) => (
          <span key={lock.code} className="kc-rb-lockline is-risk" role="status">
            <Led state="danger" label="账户被限额锁住" />
            {lock.code} · {lock.text}
          </span>
        ))}
        <span>
          越限 {board.breached} · 接近 {board.near}
          {board.hidden > 0 && ` · 另有 ${board.hidden} 条在「风险管理」里看`}
        </span>
        <span>实时 · 估算 · 只显示，限额与解除都不在这里</span>
        <span className="kc-rb-legend">
          {accounts.map((account) => `${codes.get(account.id) ?? '?'} ${account.name}`).join('　')}
        </span>
      </footer>
    </div>
  )
}
