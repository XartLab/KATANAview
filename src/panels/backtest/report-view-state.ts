// SPDX-License-Identifier: AGPL-3.0-only
// 报告页在同层策略重跑时的视图保持逻辑（#3990）。

/** 只有切到另一份策略报告时才回到默认「复盘」页并收起折叠区；同层改参数更新留在当前页。 */
export function shouldResetReportView(requestedKey: string, currentKey: string | undefined): boolean {
  return currentKey === undefined || requestedKey !== currentKey
}
