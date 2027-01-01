// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Top-level order ticket panel dispatcher routing between A-share read-only,
 * missing-account empty state, replay ticket, paper ticket, and exchange ticket.
 */
import { formulaBlocked } from '../kit/order/formula-blocked'
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import type { Account, SliceMethod } from '@katanaview/ledger'
import { nextAuction, sessionOf } from '@katanaview/market/rules'
import { now as clockNow } from '../../connections/clock'
import { useTradeQuote } from '../../connections/sources/trade-quote'
import '../../styles/replay-trading.css'
import { Button } from '../../ui/Button'
import { useNow } from '../../ui/use-now'
import { usePanelHost } from '../kit/host'
import { pickTradeAccount, tradableAccounts } from '../kit/order/trade-accounts'
import { useTrading, type TradingState } from '../kit/order/use-trading'
import { PanelState } from '../kit/PanelState'
import { startReplayFromPanel } from '../kit/replay/start-replay'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { useLocalServiceDisconnected } from '../kit/use-service-down'
import { useTopOfBook } from '../kit/symbol/use-top-of-book'
import type { PanelContext } from '../kit/types'
import { formatDateTimeOrDash } from '../ledger-tables/journal-view'
import { readAccounts } from '../ledger-tables/ledger-view'
import { useAccountsSyncing, useLedgerRead } from '../ledger-tables/use-ledger'
import { AshareTicketEmpty, openLimitUp } from './AshareTicketEmpty'
import { tradeEntry } from './no-account'
import { OrderTicketForm } from './OrderTicketForm'
import { paperMarketFor, ticketReadOnly } from './paper-instrument'
import { PaperOrderTicket } from './PaperOrderTicket'
import { TicketSymbol } from './TicketSymbol'
import { demoMarginAvailable, ticketKey } from './ticket-actions'
import { catalogTicketSpec, type TicketSpec } from './ticket-spec'

/** Entry component registered by the order-ticket panel specification. */
export function OrderTicketBody({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const trading = useTrading(host)
  const accounts = useLedgerRead(readAccounts)
  const tradeAccount = useSelector(host.store, (state) => state.prefs.tradeAccount)
  const choices = tradableAccounts(host, accounts)
  const account = pickTradeAccount(choices, tradeAccount)
  const asharePaper = account?.source === 'paper' && account.paper?.market === 'ashare'
  if (ticketReadOnly(ctx.instance.symbol, account?.replay?.instrument, asharePaper))
    return (
      <AshareTicketEmpty
        symbol={ctx.instance.symbol}
        replaying={trading.replaying}
        onSelect={() => ctx.openDialog({ type: 'instruments' })}
        onReplay={() => startReplayFromPanel(host, ctx.workspaceId)}
        onDaban={() => openLimitUp(host)}
      />
    )
  if (!account) return <NoAccount ctx={ctx} trading={trading} />
  if (account.source === 'replay') {
    const instrument = account.replay?.instrument ?? null
    if (!instrument) return null
    return (
      <ReplayTicket
        key={ticketKey(account.id, instrument)}
        ctx={ctx}
        trading={trading}
        account={account}
        choices={choices}
        instrument={instrument}
      />
    )
  }
  return (
    <ExchangeTicket
      key={ticketKey(account.id, ctx.instance.symbol ?? '')}
      ctx={ctx}
      trading={trading}
      account={account}
      choices={choices}
    />
  )
}

function NoAccount({ ctx, trading }: { ctx: PanelContext; trading: TradingState }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const venues = useSelector(host.execution.store, (state) => state.venues)
  const storage = useSelector(host.execution.store, (state) => state.storage.state)
  const syncing = useAccountsSyncing()
  const serviceDown = useLocalServiceDisconnected()
  const entry = tradeEntry(trading.connected, venues, storage)
  const resolved = useResolvedSymbol(ctx.instance.symbol ?? null)
  const market =
    resolved.state === 'ready' ? paperMarketFor(resolved.instrument) : ctx.instance.symbol ? null : 'crypto'
  const paperMarket = market === 'crypto' ? market : null
  // 账户还没读回来：不说「没有账户」，等读完再定
  if (syncing && !trading.replaying) return <PanelState title={t`正在同步账户…`} />
  if (serviceDown && !trading.replaying)
    return (
      <PanelState title={t`本机服务断了`}>
        <p>{t`正在重连本机服务，连上后自动恢复。`}</p>
      </PanelState>
    )
  return (
    <PanelState
      title={trading.replaying ? t`还没有回放账户` : t`没有能下单的账户`}
      actions={
        <>
          {!trading.replaying && entry.open && entry.paper && paperMarket && (
            <Button
              variant="primary"
              disabled={!trading.connected || storage !== 'ok'}
              onClick={() =>
                ctx.openDialog({
                  type: 'connections',
                  page: 'connections',
                  add: { paperMarket },
                })
              }
            >
              {t`开本机模拟账户`}
            </Button>
          )}
          <Button
            disabled={!entry.open}
            title={entry.open ? undefined : entry.reason}
            onClick={() => ctx.openDialog({ type: 'connections', page: 'connections', add: {} })}
          >
            {t`连接交易账户`}
          </Button>
          {trading.replaying ? (
            <Button onClick={() => host.showPanel('replayTrading')}>{t`打开回放交易`}</Button>
          ) : (
            <Button onClick={() => startReplayFromPanel(host, ctx.workspaceId)}>{t`开始回放`}</Button>
          )}
        </>
      }
    >
      <TicketSymbol symbol={ctx.instance.symbol ?? null} />
      {!entry.open && <p role="status">{entry.reason}</p>}
    </PanelState>
  )
}

const noPriceText = (lostAt: number | null): string =>
  lostAt === null ? t`等待最新价` : t`行情从 ${formatDateTimeOrDash(lostAt)} 起断开，现在没有最新价。恢复后才能下单。`

interface TicketRouteProps {
  readonly ctx: PanelContext
  readonly trading: TradingState
  readonly account: Account
  readonly choices: Account[]
}

function ReplayTicket({ instrument, ...rest }: TicketRouteProps & { readonly instrument: string }) {
  const now = useNow(60_000, clockNow)
  const [method, change] = useState<SliceMethod | null>(null)
  const resolved = useResolvedSymbol(instrument)
  return (
    <OrderTicketForm
      {...rest}
      algorithm={{ method, change }}
      instrument={instrument}
      last={rest.trading.last}
      spec={resolved.state === 'ready' ? catalogTicketSpec(resolved.instrument, now) : undefined}
    />
  )
}

function ExchangeTicket({ ctx, trading, account, choices }: TicketRouteProps) {
  const { t } = useLingui()
  const [method, change] = useState<SliceMethod | null>(null)
  const symbol = ctx.instance.symbol
  const now = useNow(60_000, clockNow)
  const resolved = useResolvedSymbol(symbol)
  const serviceDown = useLocalServiceDisconnected()
  const traded = useTradeQuote(symbol, resolved.state === 'ready' ? resolved.source : null)
  const book = useTopOfBook(
    resolved.state === 'ready' && !serviceDown && traded.lostAt === null ? resolved.feed : null,
    symbol,
  )
  const opening = useSelector(usePanelHost().store, (state) => state.openingSymbols?.get(ctx.instance.id))
  if (!symbol && opening === 'pending') return <PanelState title={t`正在连接行情…`} />
  if (resolved.state === 'serviceDown' || (serviceDown && resolved.state !== 'ready'))
    return (
      <PanelState title={t`本机服务断了`}>
        <p>{t`正在重连本机服务，连上后自动恢复。`}</p>
      </PanelState>
    )
  if (!symbol || resolved.state !== 'ready')
    return (
      <PanelState
        title={symbol ? t`品种还没就绪` : t`还没选品种`}
        actions={
          <Button variant="primary" onClick={() => ctx.openDialog({ type: 'instruments' })}>{t`选择品种`}</Button>
        }
      >
        {symbol && <p>{t`${symbol} 的品种目录还没取到，或它的数据源没连接。`}</p>}
        {!symbol && opening && opening !== 'pending' && <p>{opening.error}</p>}
      </PanelState>
    )
  const instrument = resolved.instrument
  const spec: TicketSpec = {
    ...catalogTicketSpec(instrument, now),
    demoAvailable: demoMarginAvailable(account, instrument),
  }
  const paperMarket = paperMarketFor(instrument)
  const wrongMarket = account.source === 'paper' && account.paper?.market !== paperMarket
  const blocked =
    formulaBlocked(instrument.ref) ??
    (wrongMarket
      ? paperMarket === null
        ? t`当前品种不支持本机模拟下单，仍可查看行情。`
        : paperMarket === 'ashare'
          ? t`请切换到 A 股模拟盘账户。`
          : t`请切换到加密模拟盘账户。`
      : instrument.product !== 'spot' && account.venue?.level === '1'
        ? t`这个账户是现货模式，不能下合约单：到 OKX「交易设置 › 账户模式」改成合约模式（单币种保证金）。`
        : null)
  const ticketTrading = serviceDown ? { ...trading, connected: false } : trading
  const live = serviceDown ? null : traded.quote
  const last = live ? String(live.last) : null
  const noPrice = last === null ? noPriceText(traded.lostAt) : null
  const ashare =
    account.source === 'paper' && account.paper?.market === 'ashare' && paperMarket === 'ashare'
      ? {
          auction: (kind: 'open' | 'close', at: number) => nextAuction(instrument, kind, at),
          phase: (at: number) => sessionOf(instrument, at)?.phase ?? null,
        }
      : null
  if (account.source === 'paper' && !method)
    return (
      <PaperOrderTicket
        onMethod={change}
        key={ticketKey(account.id, symbol)}
        ctx={ctx}
        trading={ticketTrading}
        account={account}
        choices={choices}
        instrument={symbol}
        last={last}
        noPrice={noPrice}
        spec={spec}
        blocked={blocked}
        openMarket={
          wrongMarket && paperMarket === 'crypto' && !choices.some((choice) => choice.paper?.market === paperMarket)
            ? paperMarket
            : null
        }
        book={book}
        ashare={ashare}
      />
    )
  return (
    <OrderTicketForm
      algorithm={
        account.source === 'paper' || account.external?.provider === 'okx'
          ? {
              method,
              change,
              noChase:
                account.external?.provider === 'okx' &&
                instrument.product !== 'future' &&
                instrument.product !== 'perp',
            }
          : undefined
      }
      key={ticketKey(account.id, symbol)}
      ctx={ctx}
      trading={ticketTrading}
      account={account}
      choices={choices}
      instrument={symbol}
      last={last}
      noPrice={noPrice}
      spec={spec}
      blocked={blocked}
      openMarket={
        wrongMarket &&
        paperMarket === 'crypto' &&
        !choices.some((choice) => choice.source === 'paper' && choice.paper?.market === paperMarket)
          ? paperMarket
          : null
      }
      book={book}
    />
  )
}
