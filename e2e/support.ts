// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import type { ConnectedAgent } from '../src/agent/bridge'
import type { PanelHarness, ServiceHarness } from './harness/panel'

declare global {
  interface Window {
    panelHarness: PanelHarness
    /** 接行情时（默认，connect 不是 off）才有：找服务的监视器和这个页面线程里的行情链路。 */
    serviceHarness?: ServiceHarness
    /** 测试里扮演 Agent 的句柄（每项资源开到最宽），测试台建的。 */
    agent?: ConnectedAgent
  }
}

/** 固定时刻：2026-10-08 03:00 UTC，当天开盘后三小时。模拟行情是时间的纯函数，同一时刻每次都一样。 */
export const FIXED_TIME = Date.UTC(2026, 9, 8, 3)

/** 设置栏里切到某个页签（左边竖排页签栏，#1832；放不下时栏自己滚，点击会滚到可见）。 */
export async function openSettingsTab(page: Page, name: string) {
  await page.getByRole('tab', { name, exact: true }).click()
}
