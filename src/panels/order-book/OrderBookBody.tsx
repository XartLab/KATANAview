// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { ChangeSymbolButton } from '../kit/ChangeSymbolButton'
import { PanelState } from '../kit/PanelState'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { SymbolState } from '../kit/symbol/SymbolState'
import type { PanelContext } from '../kit/types'
import { LiveBook } from './LiveBook'
import { BookControls } from './BookControls'
import { domContext, type BookViews } from './book-views'

export function OrderBookBody({ ctx, views }: { ctx: PanelContext; views: BookViews }) {
  const { t } = useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  const view = ctx.settings.view
  const { delta, dom } = views
  // 无历史深度的源要保留收到的第一本和各格边界。切换视图不重开 Delta 订阅。
  const [visited, setVisited] = useState(false)
  if (view === 'delta' && !visited) setVisited(true)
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
  const domCtx = domContext(ctx, dom)
  const deltaCtx = { ...ctx, spec: delta }
  const source = view === 'delta' ? delta : dom
  return (
    <div className="kc-book-panel">
      {view !== 'book' && (
        <BookControls ctx={ctx}>
          {source.tools
            ?.find((tool) => tool.id === (view === 'delta' ? 'period' : 'center'))
            ?.render?.(view === 'delta' ? deltaCtx : domCtx)}
        </BookControls>
      )}
      <div className="kc-book-view" hidden={view !== 'book'}>
        <LiveBook key={resolved.symbol} ctx={ctx} resolved={resolved} />
      </div>
      {visited && (
        <div className="kc-book-view" hidden={view !== 'delta'}>
          <delta.Body ctx={deltaCtx} />
        </div>
      )}
      {view === 'dom' && (
        <div className="kc-book-view">
          <dom.Body ctx={domCtx} />
        </div>
      )}
    </div>
  )
}
