// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { PanelHost } from '../kit/host'
import type { MenuEntry, PanelContext } from '../kit/types'
import { sortedByRecent, type WhiteboardDoc } from '../kit/whiteboard-docs'

// 研究白板工具条的「白板」菜单（#2404）：面板只存看的是哪一份文档（设置 boardId），在这里切换、新建、改名、删除。
// 顺序最近使用优先（照金融终端与编辑器的「最近打开」），工具条上的按钮与放不下时的 ⋮ 菜单用同一份。

/** 面板现在看的那份文档；设置里记的编号找不到（还没建、被删了）就是没有。 */
export const activeBoard = (docs: readonly WhiteboardDoc[], ctx: PanelContext): WhiteboardDoc | undefined =>
  docs.find((doc) => doc.id === ctx.settings.boardId)

export function boardEntries(
  ctx: PanelContext,
  host: PanelHost,
  docs: readonly WhiteboardDoc[],
  recents: readonly string[],
): MenuEntry[] {
  const active = activeBoard(docs, ctx)
  const select = (doc: WhiteboardDoc) => {
    ctx.dispatch({ type: 'set', key: 'boardId', value: doc.id })
    host.whiteboardAction({ type: 'touch', id: doc.id })
  }
  return [
    { type: 'item', label: t`新建白板…`, onSelect: () => ctx.openPanelDialog('boardName', { mode: 'create' }) },
    {
      type: 'item',
      label: t`重命名…`,
      disabled: !active,
      onSelect: () => ctx.openPanelDialog('boardName', { mode: 'rename' }),
    },
    {
      type: 'item',
      label: t`删除…`,
      disabled: !active,
      onSelect: () => ctx.openPanelDialog('boardName', { mode: 'remove' }),
    },
    ...(docs.length ? [{ type: 'separator' } as const] : []),
    ...sortedByRecent(docs, recents).map((doc): MenuEntry => ({
      type: 'item',
      label: doc.name,
      checked: doc.id === active?.id,
      onSelect: () => select(doc),
    })),
  ]
}
