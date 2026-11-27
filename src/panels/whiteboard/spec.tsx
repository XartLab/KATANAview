// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { groupTool } from '../kit/common-tools'
import type { PanelSpec, ToolSpec } from '../kit/types'
import { BoardNameDialog } from './BoardNameDialog'
import { BoardTool } from './BoardTool'
import { WhiteboardBody } from './WhiteboardBody'

// 研究白板（#319 的第一步）：无限画布，人和 AI 都能放东西；AI 的内容先是建议，人接受后才算数。内容与规则见 WhiteboardBody.tsx。
// 白板的内容是独立的白板文档（#2404，kit/whiteboard-docs.ts）：面板只存看的是哪一份（boardId，不在设置页里出现），
// 工具条的「白板」菜单切换、新建、改名、删除。工具条另有联动（给「贴品种便签」取品种）。

const boardTool: ToolSpec = {
  id: 'board',
  label: msg`白板`,
  side: 'left',
  keep: true,
  render: (ctx) => <BoardTool ctx={ctx} />,
}

export const whiteboardSpec: PanelSpec = {
  kind: 'whiteboard',
  settingsTitle: msg`研究白板`,
  tabs: [],
  fields: [
    { key: 'boardId', type: 'text', label: msg`白板`, tab: 'board', default: '', maxLength: 64, noHistory: true },
  ],
  tools: [boardTool, groupTool],
  Body: WhiteboardBody,
  dialogs: { boardName: BoardNameDialog },
  status: () => 'ready',
}
