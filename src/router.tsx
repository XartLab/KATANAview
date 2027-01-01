// SPDX-License-Identifier: AGPL-3.0-only
import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  notFound,
  Outlet,
  redirect,
  type RouterHistory,
} from '@tanstack/react-router'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { importFiles } from './panels/kit/ScriptImports'
import { activeWorkspace } from './workspace/model'
import { preloadPanels } from './workspace/preload-panels'
import { App } from './shell/App'
import { Gate } from './shell/Gate'
import { trackLastSeen } from './shell/last-seen'
import { WorkspaceInUse } from './shell/workspace/WorkspaceInUse'
import { t } from '@lingui/core/macro'
import { openSourceIds } from './connections/connect/connection'
import { sourceFor } from './connections/sources/sources'
import { exitOptions } from './panels/backtest/exit-model'
import { PanelHostContext, type PanelHost } from './panels/kit/host'
import { stillReported } from './panels/kit/order/current-report'
import { requestReport } from './panels/kit/order/report-request'
import { clearStrategyRunDraft, setStrategyRunDraft } from './panels/kit/strategy-run-draft'
import type { ConsoleController } from './workspace/store'
import { scriptPanel } from './workspace/script-panel'
import { onboardingPending } from './shell/onboarding/onboarding-model'

function WorkspaceNotFound() {
  const { t } = useLingui()
  return (
    <div className="console-mode kc-app kc-route-message" role="alert">
      <h1>{t`工作区不存在`}</h1>
      <p>{t`此链接指向的工作区不在本机存档中。`}</p>
      <Link to="/">{t`打开最近的工作区`}</Link>
    </div>
  )
}

// Hash 路由：静态托管、本地文件、预览页都能直接打开，无需服务端回退配置。
export function createConsoleRouter(controller: ConsoleController, history: RouterHistory = createHashHistory()) {
  const rootRoute = createRootRoute({
    component: Outlet,
    notFoundComponent: WorkspaceNotFound,
  })
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    // ?enter：从工作台「新窗口」打开的窗口不再过开屏页，直接走下面的「最近且没被占着」的逻辑。
    validateSearch: (search: Record<string, unknown>): { enter?: true } =>
      search.enter === true || search.enter === 'true' || search.enter === '1' ? { enter: true } : {},
    beforeLoad: async ({ search }) => {
      // 第一次打开先见初始化界面，它自己有开场；开屏页从第二次起出现。
      if (!search.enter && !onboardingPending()) return
      const id = (await controller.freeWorkspaceId()) ?? controller.store.state.workspace.activeWorkspaceId
      throw redirect({ to: '/w/$workspaceId', params: { workspaceId: id }, replace: true })
    },
    // 直接打开应用先见开屏页（#1350）：本机服务的状态与修复办法，回车进工作区。进哪个：最近用过、没被别的窗口占着的（多开窗口时第二个窗口
    // 不会撞上第一个窗口的）；放不下新的、全被占着时落到最近的那个，由工作区路由说「已在另一个窗口打开」。深链接 /w/$workspaceId 不经过这里。
    component: function IndexRoute() {
      const navigate = indexRoute.useNavigate()
      // 开屏页列表里选了哪个就进哪个（#1351，被别的窗口占着的由工作区路由说「已在另一个窗口打开」）；没选（没连上服务、全被占着）照旧挑。
      const enter = async (picked?: string) => {
        const id = picked ?? (await controller.freeWorkspaceId()) ?? controller.store.state.workspace.activeWorkspaceId
        await navigate({ to: '/w/$workspaceId', params: { workspaceId: id }, replace: true })
      }
      return <Gate onEnter={enter} controller={controller} />
    },
  })
  const workspaceRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/w/$workspaceId',
    // 激活工作区要先拿到它的锁（同一工作区只在一个窗口打开，决策记录 0028）；拿不到就不激活，页面显示「已在另一个窗口打开」。
    beforeLoad: async ({ params, preload }) => {
      const next = controller.store.state.workspace.workspaces.find((w) => w.id === params.workspaceId)
      if (!next) throw notFound()
      preloadPanels(next)
      return { claimed: preload ? true : await controller.claimWorkspace(params.workspaceId) }
    },
    component: function WorkspaceRoute() {
      const { workspaceId } = workspaceRoute.useParams()
      const { claimed } = workspaceRoute.useRouteContext()
      // 开着工作台就记「最后在场」的时刻，开屏页的交班用它算「离开多久」（#2353）；这个窗口没拿到工作区（在别的窗口开着）时不记。
      useEffect(() => (claimed ? trackLastSeen() : undefined), [claimed])
      const [dropError, setDropError] = useState('')
      useEffect(() => {
        if (!claimed) return
        const receive = (event: DragEvent) => {
          if (!event.dataTransfer?.types.includes('Files') || document.querySelector('.kc-script-actions')) return
          if (event.type === 'dragover') {
            event.preventDefault()
            return
          }
          const files = Array.from(event.dataTransfer.files)
          if (!files.some((file) => /\.pine$/i.test(file.name))) return
          event.preventDefault()
          const { layout } = activeWorkspace(controller.store.state.workspace)
          const charts = layout.panes.flatMap((pane) => {
            const w = pane.widgets[pane.activeWidgetIndex]
            return w?.kind === 'chart' ? [{ pane, chart: w }] : []
          })
          const target = charts.find((c) => c.pane.id === layout.focusedPaneId) ?? charts[0]
          if (!target) return setDropError(t`没有联动的图表`)
          void importFiles(host, files).then(({ first, errors }) => {
            if (first) {
              const opened = host.showScriptPanel(target.chart.id, 'editor', first)
              if (!opened.ok) errors.push(opened.message)
            }
            setDropError(errors.join(' · '))
          })
        }
        window.addEventListener('dragover', receive, true)
        window.addEventListener('drop', receive, true)
        return () => {
          window.removeEventListener('dragover', receive, true)
          window.removeEventListener('drop', receive, true)
        }
      }, [claimed, workspaceId])
      if (!claimed) return <WorkspaceInUse controller={controller} workspaceId={workspaceId} />
      return (
        <PanelHostContext value={host}>
          {dropError && (
            <button type="button" className="kc-script-drop-error" onClick={() => setDropError('')}>
              {dropError} ×
            </button>
          )}
          <App controller={controller} workspaceId={workspaceId} />
        </PanelHostContext>
      )
    },
  })
  const router = createRouter({ routeTree: rootRoute.addChildren([indexRoute, workspaceRoute]), history })
  const host: PanelHost = {
    ...controller,
    showScriptPanel: scriptPanel(controller),
    openStrategyRun(draft) {
      const id = controller.createWorkspaceFromTemplate(`ws-${crypto.randomUUID()}`, 'strategy-run', draft.symbol)
      if (!id) return { ok: false, message: t`工作区已满，请关闭一个标签后重试` }
      setStrategyRunDraft(id, draft)
      void router
        .navigate({ to: '/w/$workspaceId', params: { workspaceId: id } })
        .catch(() => clearStrategyRunDraft(id))
      return { ok: true, id }
    },
    openReport(report) {
      const gone = { ok: false, message: t`图上已经不是那份回测` } as const
      for (const { id: workspaceId, layout } of controller.store.state.workspace.workspaces) {
        const pane = layout.panes.find((item) => item.widgets.some((widget) => widget.id === report.chartId))
        if (!pane) continue
        const index = pane.widgets.findIndex((widget) => widget.id === report.chartId)
        // 图和回测面板叠在同一格时切到一个就盖住另一个，图不在前台算不出报告。
        const covered = pane.widgets.some((widget) => widget.kind === 'backtest')
        const backtest = layout.panes.flatMap((item) => item.widgets).find((widget) => widget.kind === 'backtest')
        const env = {
          exits: exitOptions(backtest?.config.settings ?? {}),
          source:
            sourceFor(report.symbol, openSourceIds(controller.store.state.prefs.connections), report.chartId)?.id ??
            null,
        }
        if (covered || !stillReported(report, pane.widgets[index], env)) return gone
        const show = () => {
          // 那个工作区开在别的窗口时，页面已经说明，不去动它的布局。
          if (!controller.locks.held().has(workspaceId)) return
          controller.selectWidgetTab(workspaceId, pane.id, index)
          if (layout.maximizedPaneId) controller.maximizePane(workspaceId, layout.maximizedPaneId)
          const shown = backtest ? controller.showPanel('backtest') : controller.placePanel(report.chartId, 'backtest')
          if (shown.ok) requestReport(workspaceId, `${report.chartId}:${report.layerId}`)
        }
        void router.navigate({ to: '/w/$workspaceId', params: { workspaceId } }).then(show, () => undefined)
        return { ok: true, id: workspaceId }
      }
      return gone
    },
  }
  return router
}

export type ConsoleRouter = ReturnType<typeof createConsoleRouter>

declare module '@tanstack/react-router' {
  interface Register {
    router: ConsoleRouter
  }
}
