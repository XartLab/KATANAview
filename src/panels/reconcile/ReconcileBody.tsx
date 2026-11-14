// SPDX-License-Identifier: AGPL-3.0-only
import '../../styles/reconcile.css'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState } from 'react'
import { canon, dec, ZERO, type Account, type Ledger } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { LedgerFrame } from '../ledger-tables/LedgerFrame'
import { useAccountsSyncing, useLedgerRead, usePrices } from '../ledger-tables/use-ledger'
import { buildReconcileList } from './reconcile-list-model'
import { buildReconcileView, windowRange, WINDOWS, type WindowId } from './reconcile-model'
import { ReconcileList } from './ReconcileList'
import { StatusLine } from './StatusLine'
import { StructureChart } from './StructureChart'

// 对账与盈亏结构（#1952）：打开就知道 KATANA 的账和交易所对不对得上、钱是怎么从「按下单价」变成「到手」的。
// 只做成交层的对账；账单（资金费）与余额两层要本机服务给数据，图上写「未实装」。设置（时间窗、页、账户）都走 ctx.dispatch。

const isOkx = (account: Account) => account.external?.provider === 'okx' && account.archivedAt === null
const readAccounts = (ledger: Ledger): Account[] => (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(isOkx)
const VENUE = 'OKX'
/** 时间窗末端跟着时钟走：每分钟追一次现在。 */
const TICK_MS = 60_000

export function ReconcileBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const accounts = useLedgerRead(readAccounts)
  const syncing = useAccountsSyncing()
  const version = useSelector(host.ledger.store, (state) => state.version)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [])

  const windowId = (WINDOWS as readonly string[]).includes(String(ctx.settings.window))
    ? (ctx.settings.window as WindowId)
    : 'day'
  const page = ctx.settings.page === 'list' ? 'list' : 'structure'
  const account = accounts.find((entry) => entry.id === ctx.settings.account) ?? accounts[0]
  const accountId = account?.id ?? ''

  // 还没平的仓位：浮动盈亏要现价，每个仓位都有价才算，缺一个就不给数（不猜）
  const open = useMemo(
    () =>
      host.ledger
        .derive()
        .positions(accountId)
        .filter((row) => !dec(row.qty).isZero()),
    // 台账版本是读的输入（读的是台账这个可变对象）
    // oxlint-disable-next-line react/exhaustive-deps
    [host.ledger, accountId, version],
  )
  const instruments = useMemo(() => [...new Set(open.map((row) => row.instrument))], [open])
  const prices = usePrices(instruments)

  const range = useMemo(() => windowRange(windowId, now), [windowId, now])
  const view = useMemo(() => {
    if (!accountId) return null
    let floating: string | null = '0'
    if (instruments.length > 0) {
      let sum = ZERO
      for (const instrument of instruments) {
        const price = prices.get(instrument)
        const one = price === undefined ? null : host.ledger.derive().unrealized(accountId, instrument, price)
        if (!one) {
          floating = null
          break
        }
        sum = sum.plus(dec(one.amount))
      }
      if (floating !== null) floating = canon(sum)
    }
    return buildReconcileView(host.ledger, accountId, range, floating)
    // 台账版本是读的输入
    // oxlint-disable-next-line react/exhaustive-deps
  }, [host.ledger, accountId, range, instruments, prices, version])
  const rows = useMemo(
    () => (view ? buildReconcileList(host.ledger, accountId, view.run) : []),
    [host.ledger, accountId, view],
  )

  const set = (key: string, value: string) => ctx.dispatch({ type: 'set', key, value })

  if (!account || !view)
    return (
      <LedgerFrame ctx={ctx}>
        {syncing ? (
          <PanelState title={t`正在同步账户…`} />
        ) : (
          <PanelState tag={t`未连接`} title={t`还没有连接交易所账户`}>
            <p>{t`连上 OKX 账户后，这里把 KATANA 的账和交易所逐笔对一遍，并画出钱是怎么从按下单价变成到手的。`}</p>
            <div className="kc-panel-state-actions">
              <Button
                variant="primary"
                onClick={() => ctx.openDialog({ type: 'connections', page: 'connections', add: {} })}
              >
                {t`连接交易账户`}
              </Button>
            </div>
          </PanelState>
        )}
      </LedgerFrame>
    )

  return (
    <LedgerFrame ctx={ctx}>
      <div className="kc-rc">
        <p className="kc-rc-meta">
          {`RECONCILE · ${account.name} · ${{ day: t`今日`, week: t`本周`, month: t`本月` }[windowId]} · UTC`}
        </p>
        <StatusLine state={view.state} currency={view.currency} venue={VENUE} run={view.run} windowFrom={range.from} />
        <div className="kc-rc-bar-row">
          <Segmented
            size="sm"
            label={t`时间窗`}
            value={windowId}
            options={[
              ['day', t`今日`],
              ['week', t`本周`],
              ['month', t`本月`],
            ]}
            onValue={(value) => set('window', value)}
          />
          <Segmented
            size="sm"
            label={t`页`}
            value={page}
            options={[
              ['structure', t`盈亏结构`],
              ['list', t`对账列表`],
            ]}
            onValue={(value) => set('page', value)}
          />
          <span className="kc-rc-account">{account.name}</span>
        </div>
        {page === 'structure' ? (
          <>
            <StructureChart
              bars={view.bars}
              state={view.state}
              currency={view.currency}
              onOpenList={() => set('page', 'list')}
            />
            <ul className="kc-rc-notes">
              {view.trades === 0 && <li>{t`这段时间没有成交。`}</li>}
              {view.noArrival > 0 && (
                <li>{t`${view.noArrival} 笔成交没有下单时刻价格（外部下单或更早的成交），滑点没算它们，也不估。`}</li>
              )}
              {view.noOpen > 0 && <li>{t`${view.noOpen} 组平仓缺开仓成交，毛盈亏算不出，没算进来。`}</li>}
              {view.otherCurrency > 0 && (
                <li>{t`${view.otherCurrency} 项盈亏或手续费不是 ${view.currency}，没算进来。`}</li>
              )}
              <li>{t`账单（资金费）与余额两层的对账还没实装。`}</li>
            </ul>
          </>
        ) : (
          <ReconcileList rows={rows} venue={VENUE} currency={view.currency} />
        )}
      </div>
    </LedgerFrame>
  )
}
