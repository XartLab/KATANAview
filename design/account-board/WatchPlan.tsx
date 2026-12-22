// SPDX-License-Identifier: AGPL-3.0-only
import { useState, type ReactNode } from 'react'
import { useSelector } from '@tanstack/react-store'
import { Tabs, TabsList, TabsTrigger, TabsContent, Button } from '@katana-ui/react'
import { openSourceIds } from '../../src/connections/connect/connection'
import { loadDirectory, useDirectory } from '../../src/connections/sources/data-sources'
import { watchlistName } from '../../src/panels/kit/symbol/watchlist-name'
import { toggleSymbol, watchlistSymbols } from '../../src/panels/kit/symbol/watchlists'
import { SymbolSearch } from '../../src/shell/menus/SymbolSearch'
import type { ConsoleController } from '../../src/workspace/store'
import { Review } from './Review'

const choices = [
  ['multiMinute', '多股分时'],
  ['watchlist-risk', '波动与回撤'],
  ['watchlist', '迷你 K 线'],
  ['tickerTape', '跑马灯'],
  ['watchlist-scatter', '强弱象限'],
]
const current = 'BTCUSDT-PERP.BINANCE'
export function WatchPlan({
  controller,
  before,
  render,
}: {
  controller: ConsoleController
  before: ReactNode
  render: (add: () => void) => ReactNode
}) {
  const [search, setSearch] = useState(false)
  const [notice, tell] = useState('')
  const sources = useSelector(controller.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(search ? sources : [])
  const list = useSelector(controller.store, (s) => s.prefs.watchlists[0])
  const favorites = useSelector(controller.store, (s) => s.prefs.symbolFavorites)
  const widget = useSelector(controller.store, (s) => s.workspace.workspaces[0].layout.panes[0].widgets[0])
  if (!widget) return <a href="?solo=watch-plan">重新打开自选对照</a>
  const refs = watchlistSymbols(list)
  const kind = widget.kind === 'analysis' ? String(widget.config.settings.tool) : widget.kind
  const toggle = (ref: string) => {
    const { action, done } = toggleSymbol(list, ref)
    const result = controller.watchlistAction(action)
    tell(result.message ?? done)
    return result.message ?? done
  }
  function change(id: string) {
    if (kind === id) return
    const analysis = id.startsWith('watchlist-')
    const ok = controller.replaceWidget(
      controller.activeWorkspace().id,
      'p1',
      analysis ? 'analysis' : id,
      analysis ? { tool: id } : id === 'watchlist' ? { miniK: true } : {},
    )
    if (!ok) {
      tell('无法打开该视图')
      return
    }
    const now = controller.activeWorkspace().layout.panes[0].widgets[0]
    if (analysis) controller.panelAction(now.id, { type: 'symbol', symbol: refs[0] ?? current })
    tell('')
  }
  const unavailable = () => {
    setSearch(false)
    tell('白板只用现有行情连接，连接管理和公式在工作台内操作。')
  }
  const add = () => setSearch(true)
  return (
    <Review
      mode="watch"
      before={before}
      extra={
        <Button
          size="sm"
          disabled={!refs.length}
          onClick={() => {
            const result = controller.watchlistAction({ type: 'clear', list: list.id })
            tell(result.ok ? '已清空白板自选' : (result.message ?? '清空失败'))
          }}
        >
          重试空列表
        </Button>
      }
      after={
        <Tabs className="kr-views" value={kind} onValueChange={change}>
          <div className="kr-strip">
            <TabsList className="kr-tabs" variant="line" aria-label="自选视图">
              {choices.map(([id, name]) => (
                <TabsTrigger key={id} value={id}>
                  {name}
                </TabsTrigger>
              ))}
            </TabsList>
            <span className="kr-count">
              {watchlistName(list)} · {refs.length}
            </span>
            <Button size="sm" onClick={add}>
              ＋ 添加品种
            </Button>
          </div>
          <SymbolSearch
            dialog={search ? { type: 'instruments', mode: 'watchlist', list: list.id } : null}
            directory={directory}
            market="general"
            picked={new Set(refs)}
            favorites={favorites}
            onFavorite={(base) => controller.symbolFavoriteAction({ type: 'toggle', base })}
            onOpenChange={setSearch}
            onConnect={unavailable}
            onAddConnection={unavailable}
            onFormula={unavailable}
            onRetry={(src) => loadDirectory(sources, true, src)}
            canCompare={false}
            onPick={toggle}
          />
          <TabsContent className="kr-content" value={kind}>
            {refs.length ? (
              <div className="kr-live">{render(add)}</div>
            ) : (
              <div className="kr-start">
                <strong>给「{choices.find(([key]) => kind === key)?.[1]}」加入第一个品种</strong>
                <span>加入「{watchlistName(list)}」后，五个视图都会读到它。</span>
                <div>
                  <Button size="sm" onClick={() => toggle(current)}>
                    ＋ 当前品种 BTCUSDT
                  </Button>
                  <Button size="sm" onClick={add}>
                    搜索并多选
                  </Button>
                </div>
              </div>
            )}
            <div className="kr-list" role="status">
              {refs.map((ref) => (
                <button key={ref} aria-label={'移除 ' + ref} onClick={() => toggle(ref)}>
                  {ref} ×
                </button>
              ))}
              <span>{notice || '当前品种来自白板图表 · Binance 永续'}</span>
            </div>
          </TabsContent>
        </Tabs>
      }
      foot={
        <>
          <span>这里按品种统计波动与回撤，历史不足时保留自选。</span>
          <a href="?solo=account-plan">账户净值回撤 ↗</a>
          <a href="?solo=audit&entry=backtest">回测 → 概览 → 权益与回撤 ↗</a>
        </>
      }
    />
  )
}
