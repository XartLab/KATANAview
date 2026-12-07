// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { lazy, useLayoutEffect, useMemo, useRef } from 'react'
import { openSourceIds } from '../../connections/connection'
import { renderProblem } from '../../i18n/problem'
import { pageIdOf, type PageIssue } from '../../analysis/user-page'
import { formatMonthDayMinute } from '../../time/format'
import { Button } from '../../ui/Button'
import { LoadingBoundary } from '../../ui/LoadingBoundary'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { resolveWatchlist } from '../kit/watchlists'
import { watchlistName } from '../kit/watchlist-name'

// 表格那一摊（DataTable 与分析组件的样式）按需加载，同 AnalysisBody 的 AnalysisSurface。
const UserPageView = lazy(() =>
  import('../../analysis/UserPageView').then((module) => ({ default: module.UserPageView })),
)

// 分析组件面板里的一张自建分析页（#2783）：工具是 page:<id>。页面的定义在个人偏好里（设置 › 自建页面）。
// 停用的不取数（U02），写清是谁停的、什么时候、为什么，给一个「启用」；数据集的字段对不上（装载失败）就自动停用并写原因。
export function PageBody({ ctx }: { ctx: PanelContext }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const pages = useSelector(host.store, (state) => state.prefs.userPages)
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const id = pageIdOf(ctx.settings.tool)
  const page = pages.find((item) => item.id === id)
  const dispatch = useRef(ctx.dispatch)
  const openDialog = useRef(ctx.openDialog)
  useLayoutEffect(() => {
    dispatch.current = ctx.dispatch
    openDialog.current = ctx.openDialog
  })
  const list = resolveWatchlist(lists, ctx.settings.list)
  const listId = list.id
  const listName = watchlistName(list)
  // 行菜单的加自选与新建提醒：走宿主的唯一入口，同分析组件（AnalysisBody 的 rowActions）。
  const actions = useMemo(
    () => ({
      addToWatchlist: {
        list: listName,
        run: (symbol: string) => void host.watchlistAction({ type: 'add', list: listId, symbols: [symbol] }),
      },
      newAlert: (symbol: string) => openDialog.current({ type: 'alert', symbol }),
    }),
    [host, listId, listName],
  )

  function enable(pageId: string) {
    host.userPageAction({ type: 'enable', id: pageId, enabled: true })
  }

  if (!page)
    return (
      <PanelState title={t`这张自建页面已经删了`}>
        <p>{t`在工具条上换一份工具，或在设置 › 自建页面里重新建一张。`}</p>
      </PanelState>
    )
  if (!page.enabled) {
    const off = page.off
    const when = off ? formatMonthDayMinute(off.at) : ''
    return (
      <PanelState
        tag={off?.by === 'load' ? t`装载失败，已停用` : t`已停用`}
        title={page.definition.name}
        actions={
          off?.by === 'load' ? (
            // 装载失败的直接启用只会再失败一次：去设置里改定义，保存就重新启用。
            <Button variant="primary" onClick={() => ctx.openDialog({ type: 'settings', page: 'pages' })}>
              {t`在设置里改…`}
            </Button>
          ) : (
            <Button variant="primary" onClick={() => enable(page.id)}>
              {t`启用`}
            </Button>
          )
        }
      >
        <p>
          {off?.by === 'load'
            ? t`${when} 装载失败，自动停用：${off.reason}`
            : off
              ? t`你在 ${when} 停用了它。停用的页面不取数，也不在目录里。`
              : t`停用的页面不取数，也不在目录里。`}
        </p>
      </PanelState>
    )
  }
  const fail = (issues: readonly PageIssue[]) =>
    host.userPageAction({
      type: 'fail',
      id: page.id,
      reason: issues
        .map((issue) => renderProblem(issue.problem, i18n))
        .join(t({ message: '；', context: 'separator' })),
    })
  return (
    <div className="kc-upage-panel">
      <LoadingBoundary label={t`正在载入自建页面`} what={t`自建页面`} fill>
        <UserPageView
          definition={page.definition}
          connections={connections}
          choices={choices}
          onSymbol={(symbol) => dispatch.current({ type: 'symbol', symbol })}
          actions={actions}
          onFieldIssues={fail}
          onConnect={() => openDialog.current({ type: 'connections' })}
        />
      </LoadingBoundary>
    </div>
  )
}
