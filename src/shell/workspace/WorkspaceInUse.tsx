// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useWorkspaceName } from '../../panels/kit/use-workspace-name'
import { useNavigate } from '@tanstack/react-router'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useSyncExternalStore } from 'react'
import { MAX_WORKSPACES } from '../../workspace/model'
import type { ConsoleController } from '../../workspace/store'
import { Button } from '../../ui/Button'

// 这个工作区已在另一个窗口打开（多窗口第 1 步，决策记录 0028）：同一个工作区只在一个窗口里看，两个窗口改同一份会互相覆盖。
// 本窗口不激活它、不写存档；出路：列出当前没被别的窗口占着的工作区（最近用过的在前，每个一个按钮），再加「新建工作区」；没有空闲的就只有新建。
// 不加顶栏：这个窗口还没有工作区，顶栏的标签、菜单都没有可操作的对象。

export function WorkspaceInUse({ controller, workspaceId }: { controller: ConsoleController; workspaceId: string }) {
  const { t } = useLingui()
  const navigate = useNavigate()
  const workspaces = useSelector(controller.store, (state) => state.workspace.workspaces)
  const elsewhere = useSyncExternalStore(controller.locks.subscribe, controller.locks.elsewhere)
  useEffect(() => {
    void controller.locks.refresh()
  }, [controller])
  const nameOf = useWorkspaceName()
  const current = workspaces.find((item) => item.id === workspaceId)
  const name = current ? nameOf(current) : workspaceId
  const free = [...workspaces]
    .filter((item) => item.id !== workspaceId && !elsewhere.has(item.id))
    .sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0))
  const open = (id: string) => {
    void navigate({ to: '/w/$workspaceId', params: { workspaceId: id }, replace: true })
  }
  return (
    <div className="console-mode kc-app kc-route-message" role="alert">
      <h1>{t`这个工作区已在另一个窗口打开`}</h1>
      <p>
        {t`「${name}」正在另一个窗口里看。同一个工作区只在一个窗口里打开，这样两边的改动不会互相覆盖；要看它，请回到那个窗口，或者先把那个窗口关掉。`}
      </p>
      <div className="kc-route-actions">
        {free.map((item, index) => (
          <Button key={item.id} variant={index === 0 ? 'primary' : undefined} onClick={() => open(item.id)}>
            {t`打开「${nameOf(item)}」`}
          </Button>
        ))}
        <Button
          disabled={workspaces.length >= MAX_WORKSPACES}
          onClick={() => {
            const id = controller.createWorkspace(`ws-${crypto.randomUUID()}`)
            if (id) open(id)
          }}
        >
          {t`新建工作区`}
        </Button>
      </div>
    </div>
  )
}
