// SPDX-License-Identifier: AGPL-3.0-only
// 市场深度的「回到中间」等命令表：放在组件文件外面，DomBody.tsx 只导出组件，热替换时这张表不跟着重建。

export type DomCommands = {
  center(): void
  unfollow(): void
  clearTrades(): void
  restoreTrades(): void
  resetProfile(): void
  clearChanges(): void
}

/** 工具条的「回到中间」够不着主体的状态，经这张表找到它（跟图表的 liveCharts 一样）。 */
export const domViews = new Map<string, DomCommands>()

/** 全部市场深度回到中间（ATAS 的 Center All Smart DOM Windows）。 */
export const centerAllDoms = () => {
  for (const view of domViews.values()) view.center()
}
