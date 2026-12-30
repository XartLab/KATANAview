// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { ChangeSymbolButton } from '../kit/ChangeSymbolButton'
import { PanelState } from '../kit/PanelState'
import { BookVenues } from '../kit/market/book-venues'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { SymbolState } from '../kit/symbol/SymbolState'
import type { PanelContext } from '../kit/types'
import { LiveBook } from './LiveBook'
import { BookControls } from './BookControls'
import { useBookVenues } from './use-book-venues'
import { domContext, type BookViews } from './book-views'

export function OrderBookBody({ ctx: original, views }: { ctx: PanelContext; views: BookViews }) {
  const { t } = useLingui()
  const resolved = useResolvedSymbol(original.instance.symbol)
  const { selected, missing, key, aggregate, events } = useBookVenues(
    resolved,
    String(original.settings.extraVenues ?? ''),
  )
  const contracts =
    resolved.state === 'ready' && resolved.instrument.category === 'futures' && resolved.instrument.product === 'future'
  // 计张的交易所期货不把数量折成美元，不覆盖用户在其他品种上的偏好。
  const ctx = contracts ? { ...original, settings: { ...original.settings, units: 'base' } } : original
  const view = ctx.settings.view
  const { delta, dom } = views
  // 无历史深度的源要保留收到的第一本和各格边界。切换视图不重开 Delta 订阅。
  const [visited, setVisited] = useState(false)
  const [domVisited, setDomVisited] = useState(false)
  if (view === 'delta' && !visited) setVisited(true)
  if (view === 'dom' && !domVisited) setDomVisited(true)
  if (resolved.state !== 'ready')
    return (
      <>
        <BookControls ctx={ctx} />
        <SymbolState ctx={ctx} resolved={resolved} idle={t`选择一个品种看它的订单簿`} offline={t`未连接行情源`} />
      </>
    )
  if (!resolved.feed.subscribeDepth)
    return (
      <>
        <BookControls ctx={ctx} />
        <PanelState tag={t`不支持`} title={t`这个数据源不提供订单簿`} actions={<ChangeSymbolButton ctx={ctx} />} />
      </>
    )
  if (selected.length && !aggregate)
    return (
      <>
        <BookControls ctx={ctx} />
        <PanelState
          tag={t`聚合未就绪`}
          title={t`行情缺失或单位不兼容` + ' · ' + (missing.length ? missing : selected).join(' / ')}
        />
      </>
    )
  const domBase = domContext(ctx, dom)
  const domCtx = {
    ...domBase,
    settings: {
      ...domBase.settings,
      ...(aggregate ? { tradeBar: false, showFunding: false } : {}),
      ...(view !== 'dom' ? { tradeBar: false, bigLotSound: false } : {}),
    },
  }
  const deltaCtx = { ...ctx, spec: delta }
  const source = view === 'delta' ? delta : dom
  const status = {
    waiting: t`等待`,
    connected: t`已连`,
    gap: t`缺整本`,
    live: t`实时`,
    offline: t({ message: '断开', context: 'depth status' }),
    empty: t`空本`,
  }
  return (
    <BookVenues.Provider value={aggregate?.entries ?? null}>
      <div className="kc-book-panel" key={key || resolved.source.id + '/' + resolved.symbol}>
        {aggregate && (
          <div className="kc-book-sources">
            {t`聚合 · 只读`}
            {view === 'delta' && ' · ' + t`实时累计`}
            {aggregate.entries.map(({ symbol }) => {
              const depth = events[symbol + 'depth']
              const trades = events[symbol + 'trades']
              return (
                <div key={symbol} title={[symbol, depth?.message, trades?.message].filter(Boolean).join(' · ')}>
                  {symbol.split('.').at(-1)} · {t`盘口`} {status[depth?.state ?? 'waiting']} ·{' '}
                  {t({ message: '成交', context: 'depth status' })} {status[trades?.state ?? 'waiting']}
                </div>
              )
            })}
          </div>
        )}
        {view !== 'book' && (
          <BookControls ctx={ctx}>
            {view === 'dom' && dom.tools?.find((tool) => tool.id === 'domTrading')?.render?.(domCtx)}
            {view === 'dom' && dom.tools?.find((tool) => tool.id === 'domActions')?.render?.(domCtx)}
            {source.tools
              ?.find((tool) => tool.id === (view === 'delta' ? 'period' : 'center'))
              ?.render?.(view === 'delta' ? deltaCtx : domCtx)}
          </BookControls>
        )}
        <div className="kc-book-view" hidden={view !== 'book'}>
          <LiveBook
            ctx={aggregate ? { ...ctx, settings: { ...ctx.settings, ticker: false } } : ctx}
            resolved={aggregate ? { ...resolved, feed: aggregate.feed } : resolved}
          />
        </div>
        {visited && (
          <div className="kc-book-view" hidden={view !== 'delta'}>
            <delta.Body ctx={deltaCtx} />
          </div>
        )}
        {domVisited && (
          <div className="kc-book-view" hidden={view !== 'dom'}>
            <dom.Body ctx={domCtx} />
          </div>
        )}
      </div>
    </BookVenues.Provider>
  )
}
