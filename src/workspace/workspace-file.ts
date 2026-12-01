// SPDX-License-Identifier: AGPL-3.0-only
import type { WhiteboardDoc } from '../panels/kit/whiteboard-docs'
import type { ConsoleWorkspace, LegacyBoard } from './model'

// 工作区文件（导出 / 导入）里的研究白板（#2404）：白板内容挪成白板文档以后，面板上只剩 boardId，
// 单导出工作区就会把白板内容丢在外面。所以导出时把面板看的那份白板内容写回面板上（文件格式的一部分），
// 导入时读档已经把它取出来（decodeWorkspaceState 的 legacy），在这边新建成文档、把面板指过去。

/** 导出用：每个研究白板面板带上它看的那份白板内容。找不到文档的面板原样导出（导入后是空白板，不编内容）。 */
export function withBoards(workspace: ConsoleWorkspace, docs: readonly WhiteboardDoc[]): ConsoleWorkspace {
  const byId = new Map(docs.map((doc) => [doc.id, doc]))
  return {
    ...workspace,
    layout: {
      ...workspace.layout,
      panes: workspace.layout.panes.map((pane) => ({
        ...pane,
        widgets: pane.widgets.map((widget) => {
          const id = widget.kind === 'whiteboard' ? widget.config.settings.boardId : undefined
          const doc = typeof id === 'string' ? byId.get(id) : undefined
          return doc ? { ...widget, title: widget.title ?? doc.name, board: doc.board } : widget
        }),
      })),
    },
  }
}

/** 同一导出文档的面板共用一个新文档；没有原编号的旧面板各建一份。 */
export function importBoards(
  workspace: ConsoleWorkspace,
  legacy: readonly LegacyBoard[],
  create: (board: LegacyBoard) => string | undefined,
) {
  const contentByWidget = new Map(legacy.map((board) => [board.widgetId, board]))
  const newBySource = new Map<string, string>()
  const createdIds = new Set<string>()
  const bound: ConsoleWorkspace = {
    ...workspace,
    layout: {
      ...workspace.layout,
      panes: workspace.layout.panes.map((pane) => ({
        ...pane,
        widgets: pane.widgets.map((widget) => {
          const content = contentByWidget.get(widget.id)
          if (!content) return widget
          const sourceId = widget.config.settings.boardId
          const sharedId = typeof sourceId === 'string' ? newBySource.get(sourceId) : undefined
          const boardId = sharedId ?? create(content)
          if (!boardId) return widget
          if (!sharedId) {
            createdIds.add(boardId)
            if (typeof sourceId === 'string') newBySource.set(sourceId, boardId)
          }
          return { ...widget, config: { ...widget.config, settings: { ...widget.config.settings, boardId } } }
        }),
      })),
    },
  }
  return { workspace: bound, createdIds }
}
