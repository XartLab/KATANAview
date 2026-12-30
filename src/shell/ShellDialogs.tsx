// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { openSourceIds } from '../connections/connect/connection'
import { useSelector } from '@tanstack/react-store'
import { useSearchDirectory } from '../connections/sources/search-directory'
import { loadDirectory } from '../connections/sources/data-sources'
import { PanelState } from '../panels/kit/PanelState'
import { searchMarket } from '../panels/kit/symbol/search-market'
import type { ShellDialog } from '../panels/kit/types'
import { watchlistName } from '../panels/kit/symbol/watchlist-name'
import {
  homeList,
  isVirtualView,
  listColor,
  resolveWatchlist,
  toggleSymbol,
  watchlistSymbols,
  type Watchlist,
} from '../panels/kit/symbol/watchlists'
import { ConsoleDialog } from '../ui/ConsoleDialog'
import type { ConsoleController } from '../workspace/store'
import { activeWorkspace, findWidget } from '../workspace/model'
import { specFor } from '../panels/registry'
import { AlertDialog, AppSettingsDialog, ConnectionsDialog } from './shell-overlays'
// 品种搜索静态引：在图上打字直接开它，按需加载会丢掉加载期间的按键。
import { SymbolSearch } from './menus/SymbolSearch'
import { placeWizardChart } from './settings/keyboard-wizard'

// 外壳级对话框：连接、设置、关于、品种搜索、建告警、未实装入口。只显示真实连接到的数据；没连接时如实空着。

export function ShellDialogs({
  dialog,
  controller,
  onClose,
  onOpen,
}: {
  dialog: ShellDialog | null
  controller: ConsoleController
  onClose: () => void
  onOpen: (dialog: ShellDialog) => void
}) {
  const { t } = useLingui()
  const close = (open: boolean) => {
    if (!open) onClose()
  }
  const connections = useSelector(controller.store, (state) => openSourceIds(state.prefs.connections))
  const agent = useSelector(controller.store, (state) => state.prefs.agent)
  const directory = useSearchDirectory(
    dialog?.type === 'instruments' ? connections : [],
    dialog?.type === 'instruments',
  )
  const instruments = dialog?.type === 'instruments' ? dialog : null
  const lists = useSelector(controller.store, (state) => state.prefs.watchlists)
  const favorites = useSelector(controller.store, (state) => state.prefs.symbolFavorites)
  // 往自选里加时可以在搜索窗里换要加进哪个列表（#2168）：选的记着是从哪个列表打开的，换了面板或关了窗就回到打开它的那个。
  const [chosen, setChosen] = useState<{ from: string; id: string } | null>(null)
  const from = instruments?.mode === 'watchlist' ? (instruments.list ?? '') : null
  if (from === null && chosen) setChosen(null)
  const targetId = chosen && chosen.from === from ? chosen.id : from
  // 从「全部」「未分组」打开的：加进第一个普通列表（W12），页脚能换
  const adding =
    instruments?.mode === 'watchlist'
      ? isVirtualView(targetId)
        ? homeList(lists)
        : resolveWatchlist(lists, targetId)
      : null
  const picked = adding ? new Set(watchlistSymbols(adding)) : undefined
  // 打开品种搜索的面板：能对比的（图表）出「图表对比」那一栏，选了就按面板自己的做法加上去。
  const target = instruments?.widgetId
    ? (findWidget(controller.store.state.workspace, instruments.widgetId)?.widget ?? null)
    : null
  const compare = target ? specFor(target.kind).compare : undefined
  // 往自选里加：点一下加、再点一下去掉（照 OpenMarket 的勾选），窗口不关，说一句加上了没有。
  const toggle = (list: Watchlist, ref: string): string => {
    const { action, done } = toggleSymbol(list, ref)
    const result = controller.watchlistAction(action)
    return result.message ?? done
  }
  return (
    <>
      <ConnectionsDialog
        onDismiss={onClose}
        when={dialog?.type === 'connections'}
        open={dialog?.type === 'connections'}
        onOpenChange={close}
        page={dialog?.type === 'connections' ? dialog.page : undefined}
        connection={dialog?.type === 'connections' ? dialog.connection : undefined}
        add={dialog?.type === 'connections' ? dialog.add : undefined}
        agent={agent}
        onAgent={(next) => controller.setAgent(next)}
        controller={controller}
      />
      <SymbolSearch
        dialog={instruments}
        directory={directory}
        market={searchMarket(instruments?.symbol, activeWorkspace(controller.store.state.workspace).market)}
        picked={picked}
        lists={adding ? lists.map((list) => [list.id, watchlistName(list)] as const) : undefined}
        listId={adding?.id}
        onList={(id) => from !== null && setChosen({ from, id })}
        membership={
          adding
            ? {
                lists: lists.map((list) => ({ id: list.id, name: watchlistName(list), color: listColor(list) })),
                of: (ref) =>
                  new Set(lists.filter((list) => watchlistSymbols(list).includes(ref)).map((list) => list.id)),
                toggle: (ref, id) => {
                  const list = lists.find((item) => item.id === id)
                  return list ? toggle(list, ref) : ''
                },
              }
            : undefined
        }
        favorites={favorites}
        onFavorite={(base) => controller.symbolFavoriteAction({ type: 'toggle', base })}
        canCompare={compare !== undefined}
        onOpenChange={close}
        onConnect={() => onOpen({ type: 'connections' })}
        onEnableAshare={() => {
          controller.setConnection('service:ashare', true)
          if (!openSourceIds(controller.store.state.prefs.connections).includes('service:ashare'))
            onOpen({ type: 'connections' })
        }}
        onAddConnection={(provider) => onOpen({ type: 'connections', add: { provider, market: true } })}
        onFormula={() =>
          onOpen({
            type: 'unbuilt',
            name: t`公式品种`,
            reference: t`OpenMarket 公式（÷ − + × 组合品种）· TradingView 价差图`,
          })
        }
        onRetry={(source) => loadDirectory(connections, true, source)}
        onPick={(ref, scale) => {
          if (adding) return toggle(adding, ref)
          if (target && compare && scale) {
            for (const action of compare(ref, scale, target.config)) {
              const result = controller.panelAction(target.id, action)
              if (!result.ok) return result.message
            }
          } else if (instruments?.widgetId)
            controller.panelAction(instruments.widgetId, { type: 'symbol', symbol: ref })
          else if (instruments?.placeChart) {
            const message = placeWizardChart(controller, ref)
            if (message) return message
          }
          onClose()
        }}
      />
      {dialog?.type === 'settings' && (
        <AppSettingsDialog
          when
          onDismiss={onClose}
          key={`${dialog.page ?? ''}\n${dialog.entry ?? ''}`}
          controller={controller}
          initialPage={dialog.page}
          entry={dialog.entry}
          onClose={onClose}
        />
      )}
      <AlertDialog
        onDismiss={onClose}
        when={dialog?.type === 'alert'}
        target={dialog?.type === 'alert' ? dialog : null}
        controller={controller}
        onClose={onClose}
      />
      <ConsoleDialog
        open={dialog?.type === 'unbuilt'}
        onOpenChange={close}
        title={dialog?.type === 'unbuilt' ? dialog.name : ''}
        description={t({ message: '这个功能的入口已就位，尚未实装。', context: 'tooltip' })}
        width={420}
      >
        {dialog?.type === 'unbuilt' && (
          <div className="k-dlg-body">
            <PanelState tag={t`未实装`} title={dialog.name}>
              <p>{t({ message: '入口已经就位，功能还没做。', context: 'tooltip' })}</p>
              <dl className="kc-facts">
                <dt>{t`参照`}</dt>
                <dd>{dialog.reference}</dd>
              </dl>
            </PanelState>
          </div>
        )}
      </ConsoleDialog>
    </>
  )
}
