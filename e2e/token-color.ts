// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'

// 浏览器测试断言颜色时按当前主题读 token，不写死色值：默认主题换过（#1775 换成 Graphite），写死的色值跟着就错了（#1804）。

/** 一个 token 在当前主题下的颜色，写成 getComputedStyle 的 rgb 形式。 */
export const tokenColor = (page: Page, name: string) =>
  page.evaluate((variable) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${variable})`
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }, name)
