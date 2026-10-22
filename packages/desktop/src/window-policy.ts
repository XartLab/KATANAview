// SPDX-License-Identifier: AGPL-3.0-only
// 窗口的导航与新窗口策略（纯函数，不碰 Electron，单测直接测）：界面只能待在自己的来源里；
// 同源的新窗口（工作区「在新窗口打开」，window.open 同一个来源）放行；https 链接交给系统浏览器；其余一律拒绝。

import { isAppPage } from './app-protocol.ts'

export type OpenDecision = 'allow' | 'external' | 'deny'

/** window.open / target=_blank 打开的网址怎么处理。 */
export function decideWindowOpen(url: string, appOrigin: string): OpenDecision {
  if (isAppPage(url, appOrigin)) return 'allow'
  try {
    return new URL(url).protocol === 'https:' ? 'external' : 'deny'
  } catch {
    return 'deny'
  }
}

/** 窗口自己要跳到的网址：只许留在界面的来源里（同一个页面里的路由、哈希变化都算）。 */
export function allowNavigation(url: string, appOrigin: string): boolean {
  return isAppPage(url, appOrigin)
}
