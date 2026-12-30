// SPDX-License-Identifier: AGPL-3.0-only
// 主窗口和各个浮窗。按键只送到有焦点的那个窗口，而鼠标可以停在另一个窗口的面板上：
// 「指针在哪、按着什么键」这类判断要把所有窗口的键盘事件都听上。
const popups = new Set<Window>()

export const appWindows = (): Window[] => [window, ...[...popups].filter((item) => !item.closed)]

export function addAppWindow(popup: Window): () => void {
  popups.add(popup)
  return () => void popups.delete(popup)
}
