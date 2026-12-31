// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { CirclePlay } from 'lucide-react'
import type { ConsoleController } from '../../workspace/store'
import { openRunCenter } from './open-run-center'

/**
 * 顶栏的「运行中心」：一直都在，不用先选品种。图表工具栏的「策略」是拿脚本做回测，这里管的是自动运行的策略。
 */
export function RunCenterButton({
  controller,
  workspaceId,
  onGo,
}: {
  controller: ConsoleController
  workspaceId: string
  onGo: (workspaceId: string) => void
}) {
  const { t } = useLingui()
  return (
    <button
      type="button"
      className="kc-pinned-tool kc-day-board"
      aria-label={t`运行中心`}
      title={t`启动、盯着和停掉自动运行的策略`}
      onClick={() => {
        const id = openRunCenter(controller, workspaceId)
        if (id !== workspaceId) onGo(id)
      }}
    >
      <CirclePlay size={15} aria-hidden="true" />
      <span className="kc-pinned-tool-text">{t`运行中心`}</span>
    </button>
  )
}
