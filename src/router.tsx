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
import { App } from './shell/App'
import { PanelHostContext } from './panels/kit/host'
import type { ConsoleController } from './workspace/store'

// Hash 路由：静态托管、本地文件、预览页都能直接打开，无需服务端回退配置。
export function createConsoleRouter(controller: ConsoleController, history: RouterHistory = createHashHistory()) {
  const rootRoute = createRootRoute({
    component: Outlet,
    notFoundComponent: () => (
      <div className="console-mode kc-app kc-route-message" role="alert">
        <h1>工作区不存在</h1>
        <p>此链接指向的工作区不在本机存档中。</p>
        <Link to="/">打开最近的工作区</Link>
      </div>
    ),
  })
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    beforeLoad: () => {
      throw redirect({
        to: '/w/$workspaceId',
        params: { workspaceId: controller.store.state.workspace.activeWorkspaceId },
        replace: true,
      })
    },
  })
  const workspaceRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/w/$workspaceId',
    beforeLoad: ({ params, preload }) => {
      if (!controller.hasWorkspace(params.workspaceId)) throw notFound()
      if (!preload) controller.activateWorkspace(params.workspaceId)
    },
    component: function WorkspaceRoute() {
      return (
        <PanelHostContext value={controller}>
          <App controller={controller} workspaceId={workspaceRoute.useParams().workspaceId} />
        </PanelHostContext>
      )
    },
  })
  return createRouter({ routeTree: rootRoute.addChildren([indexRoute, workspaceRoute]), history })
}

export type ConsoleRouter = ReturnType<typeof createConsoleRouter>

declare module '@tanstack/react-router' {
  interface Register {
    router: ConsoleRouter
  }
}
