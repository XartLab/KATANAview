// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { usePanelHost } from '../kit/host'
import { DropdownTool } from '../kit/MenuEntries'
import type { PanelContext } from '../kit/types'
import { activeBoard, boardEntries } from './board-menus'

/** 「白板」菜单：名字就是触发器，跟筛选器的方案菜单同一个样子。 */
export function BoardTool({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const docs = useSelector(host.store, (state) => state.prefs.whiteboards)
  const recents = useSelector(host.store, (state) => state.prefs.whiteboardRecents)
  const name = activeBoard(docs, ctx)?.name ?? t`未命名白板`
  return (
    <DropdownTool
      className="kc-tool-text"
      title={t`白板：${name}`}
      label={
        <>
          <b>{name}</b>
          <span className="kc-caret" aria-hidden="true">
            ▾
          </span>
        </>
      }
      entries={boardEntries(ctx, host, docs, recents)}
    />
  )
}
