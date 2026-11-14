// SPDX-License-Identifier: AGPL-3.0-only

// 应用设置窗上次看的那一页（页 id，#1832）：主菜单「设置…」不指定页，打开就停在这一页；第一次是第一页「通用」。
// 只在本次会话里记（模块变量，刷新页面回到「通用」），不进偏好与存档。
let lastPage = ''

export const lastSettingsPage = () => lastPage
export const rememberSettingsPage = (id: string) => {
  lastPage = id
}
