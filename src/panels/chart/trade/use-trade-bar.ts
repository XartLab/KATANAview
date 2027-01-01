// SPDX-License-Identifier: AGPL-3.0-only
// 快捷买卖条的薄适配：从面板上下文、盘口与回放价填 trade-bar/ 的契约；下单（点块、快捷键 quickTrade）按「超过这个名义价值要确认」那一条规则，
// 经执行客户端发给服务里的网关。
import { formulaBlocked } from '../../kit/order/formula-blocked'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useState } from 'react'
import { formatAxisPrice } from '@katanaview/chart'
import { qtyText } from '../../kit/order/order-qty'
import { appQtyStep } from '../../../execution/replay-hints'
import type { PanelContext } from '../../kit/types'
import { confirmThen, notionalOf } from '../../kit/order/confirm-rule'
import { accountText, instrumentCode } from '../../ledger-tables/ledger-view'
import { noteResult, useTradeNote } from '../../kit/order/trade-note'
import { useResolvedSymbol } from '../../kit/symbol/resolve-symbol'
import { useTopOfBook } from '../../kit/symbol/use-top-of-book'
import { useLocalServiceDisconnected } from '../../kit/use-service-down'
import { useChartFeedState } from '../hud/feed-state'
import { useLastClose } from '../hud/last-close'
import { set } from '../shared'
import { noSellableNote, sellRejection, useSpotSellable } from '../../ledger-tables/spot-sellable'
import { placeMarket, tradeQty } from './trade-actions'
import type { TradeBarProps, TradeSide } from './trade-bar/trade-bar-contract'
import { useTradeScope } from './use-trade-scope'
import { useInstanceFocus } from '../../kit/order/instance-focus'

// 块上的价跟价格轴、图例是同一种写法（图表自己的 formatAxisPrice：按品种精度、不带千分位）；
// 图还没读数（拿不到图的精度）时按回放价自己的小数位写。
const tradePrice = (last: string, precision: number | undefined) =>
  formatAxisPrice(Number(last), precision ?? last.split('.')[1]?.length ?? 0)

export function useTradeBar(ctx: PanelContext): TradeBarProps | null {
  const { t } = useLingui()
  const { host, trading, scope, account } = useTradeScope(ctx)
  const managed = useInstanceFocus(host, ctx) !== undefined
  const note = useTradeNote(ctx.instance.id)
  const sellable = useSpotSellable(scope?.accountId, scope?.instrument)
  const close = useLastClose(ctx.instance.id, ctx.instance.symbol)
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  const serviceDown = useLocalServiceDisconnected()
  const feedDisconnect = useChartFeedState(ctx.instance.id)
  const replaying = scope !== null && scope.accountId === trading.account?.id
  const serviceOffline = !replaying && (serviceDown || !trading.connected)
  const marketOffline =
    !replaying &&
    (feedDisconnect !== null ||
      resolved.state === 'serviceDown' ||
      (resolved.state === 'ready' && resolved.source.offline !== undefined))
  const disconnected = serviceOffline || marketOffline
  const book = useTopOfBook(
    resolved.state === 'ready' && !replaying && !disconnected ? resolved.feed : null,
    ctx.instance.symbol,
  )
  // 命令发给服务、等回答：这期间再点不发第二张单（按钮不置灰：置灰会丢掉键盘焦点）
  const [busy, setBusy] = useState(false)
  const qty = scope ? tradeQty(ctx.settings.orderQty, scope.instrument) : ''
  // 锁着时按钮不灰：减仓的单服务放行，开仓的单服务拒，原因写在条的右边（决策记录 0029 第 4 节）
  const formula = formulaBlocked(ctx.instance.symbol)
  const blocked =
    formula ??
    (serviceOffline
      ? t`本机服务断了`
      : marketOffline
        ? t`行情断了，正在重连`
        : !trading.connected
          ? t`未连接本机服务`
          : trading.last === null
            ? replaying
              ? t`回放到第一笔成交后才有最新价`
              : t`图上还没有价格`
            : undefined)
  const go = (side: TradeSide) => {
    if (busy || !scope) return
    // 不能开空的品种：卖出块灰着也拦不住快捷键，图上还没有价格时也要写明原因
    const rejected = () => sellRejection(host, { account: scope.accountId, instrument: scope.instrument, side })
    const now = rejected()
    if (now) return void noteResult(ctx.instance.id, Promise.resolve(now))
    if (blocked !== undefined) return
    const code = instrumentCode(scope.instrument)
    const name = side === 'buy' ? t`买入` : t`卖出`
    confirmThen(
      host,
      ctx,
      notionalOf(qty, trading.last),
      {
        side,
        title: t`确认${name} ${code}`,
        lines: [
          t`${name} ${code} · 市价 ${qtyText(qty, scope.instrument)}`,
          ...(account ? [accountText(account)] : []),
        ],
        run: () => {
          const late = rejected()
          if (late) return void noteResult(ctx.instance.id, Promise.resolve(late))
          setBusy(true)
          void noteResult(ctx.instance.id, placeMarket(host.execution, scope, side, qty)).finally(() => setBusy(false))
        },
      },
      account?.source,
    )
  }
  // 快捷键点不到置灰的块，原因要写在条的右边。
  const shortcut = useEffectEvent((side: TradeSide) => {
    if (formula === undefined) return go(side)
    void noteResult(ctx.instance.id, Promise.resolve({ ok: false, code: 'invalid', message: formula }))
  })
  useEffect(
    () =>
      host.link.subscribe(ctx.instance.id, (message) => {
        if (message.type === 'quickTrade') shortcut(message.side)
      }),
    [host, ctx.instance.id],
  )
  if (!scope) return null
  const last = trading.last === null ? null : tradePrice(trading.last, close?.precision)
  const quoted = (value: number | null | undefined) => (value ? tradePrice(String(value), close?.precision) : last)
  return {
    label: replaying || !account ? t`回放交易下单` : t`下单到 ${accountText(account)}`,
    account: account && !replaying ? { name: account.name, source: account.source } : undefined,
    prices: disconnected ? { sell: null, buy: null } : { sell: quoted(book?.bid), buy: quoted(book?.ask) },
    qty: {
      stored:
        typeof ctx.settings.orderQty === 'number' && ctx.settings.orderQty > 0 ? String(ctx.settings.orderQty) : '',
      fallback: tradeQty(0, scope.instrument),
      least: appQtyStep(scope.instrument),
      describe: (value) => qtyText(value, scope.instrument),
      onChange: (value) => set(ctx, 'orderQty', value),
    },
    blocked,
    sellBlocked: sellable?.blocked ? noSellableNote(sellable.blocked) : undefined,
    locked: trading.locked,
    note: note?.text ?? null,
    clickTrading: managed
      ? undefined
      : {
          checked: ctx.settings.chartClickTrading === true,
          onChange: (checked) => set(ctx, 'chartClickTrading', checked),
        },
    onTrade: go,
  }
}
