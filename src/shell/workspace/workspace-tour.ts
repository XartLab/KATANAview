// SPDX-License-Identifier: AGPL-3.0-only
import type { SignalMotionProps } from '@katana-ui/react'
import { msg } from '@lingui/core/macro'
import type { MessageDescriptor } from '@lingui/core'

// 工作区教程（#2290，KatanaUI#107 差距表第 9 项）：照 OKX 网页版的 3 步工作区引导（2026-11-23 实测：首次打开出现、可跳过；我们只从菜单开，首次打开是初始化界面，
// 侧栏「工作区教程」可以再看），每一步的卡片贴着它讲的那个真实元素出现。我们的入口在 菜单 › 帮助 › 工作区教程。
// 只讲界面上现在真有的入口；还在 PR 里没合的（恢复默认布局与布局撤销 #2283、模板缩略图与存为模板 #2284、
// 面板目录分组与拖进格子 #2285）合进来以后再补进步骤。不放假数据：没连行情时讲空态和连接入口。

type TourStep = {
  id: string
  signal: NonNullable<SignalMotionProps['variant']>
  /** 卡片贴着哪个元素：按顺序找，第一个找得到、有大小的那个；都没有就停在窗口中间，不画高亮。 */
  targets: readonly string[]
  title: MessageDescriptor
  /** 几句要点，一句一行。 */
  points: readonly MessageDescriptor[]
}

/** 第一个格子的头部（格子外壳 workspace/PaneFrame.tsx）。 */
const PANE_HEAD = '.kc-pane .kc-panel-header'

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'panes',
    signal: 'slice-in',
    // 「双击格子头部最大化，右键是面板菜单」照 workspace/PaneFrame.tsx 的格子头部：onDoubleClick（不止一个格子时）与 ContextMenu「面板菜单」。
    targets: [PANE_HEAD],
    title: msg`格子与页签`,
    points: [
      msg`工作区由格子拼成，一格放一个或几个面板，几个面板叠成页签。`,
      msg`按住面板标题或页签拖到格子，落在中间并成页签，落在上下左右边拆出新格，按 Esc 取消`,
      msg`格子之间的分割线可以拖；双击格子头部最大化，右键是面板菜单。`,
    ],
  },
  {
    id: 'link',
    signal: 'voltron',
    // 联动组的色点在面板工具条最左边（panels/kit/toolbar/common-tools.tsx 的 groupTool）；格子都空着时没有，退回格子头部。
    targets: ['.kc-tool-group', PANE_HEAD],
    title: msg`联动组`,
    points: [
      msg`面板工具条左边的色点是联动组：点它选联动组 A–D，或「不联动」`,
      msg`同组面板一起换品种；周期、板块、交易日、十字线和时间跟不跟，在菜单「组内同步」里逐项开关`,
      msg`新加的面板跟着它所在格子的联动组走，不用再选一遍品种。`,
    ],
  },
  {
    id: 'layout',
    signal: 'build-on',
    // 「图表的空态里也有连接按钮」：没连行情时图表格子里的「连接模拟行情」「全部连接…」，e2e/journeys/j01-first-open.spec.ts 第 1 步断言。
    targets: ['.kc-layout-trigger'],
    title: msg`布局与添加面板`,
    points: [
      msg`顶栏的「布局」把图表一键排成 1–9 张图。`,
      msg`「+」新建：新面板加进选中格子，也能开新标签或从模板新建工作区；空格子点「选择一个面板」`,
      msg`没连行情时面板是空的，请在菜单›连接接上数据源，图表的空态里也有连接按钮`,
      msg`想再看一遍：菜单 › 帮助 › 工作区教程。`,
    ],
  },
]
