// SPDX-License-Identifier: AGPL-3.0-only
import { useHeightOf } from './use-height-of'

/**
 * 矮面板的界线（rem）：容器高不到这么多就算矮。样式里的容器查询写同一个数（`@container … (height < 20rem)`，账户面板的
 * ledger-accounts.css 早就在用这一条），这里给只能在脚本里定的东西用（DataGrid 的行高档位）。默认布局里图表下面的账户面板约 230px，
 * 去掉标题条与页签、正文只有 160px 出头，远在界线下；最大化的面板远在界线上。
 */
export const SHORT_PANEL_REM = 20

/** 这个元素现在是不是矮的（没挂上时 false）。 */
export function useShortPanel(element: HTMLElement | null): boolean {
  const height = useHeightOf(element)
  if (height === null) return false
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  return height < SHORT_PANEL_REM * rem
}
