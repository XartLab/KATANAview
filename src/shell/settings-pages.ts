// SPDX-License-Identifier: AGPL-3.0-only
import { SoundSettingsPage } from './SoundSettingsPage'
import type { SettingsPage } from './settings-types'

// 设置窗口的页表（#397、#398）：一行一页，加页只加一行（再给页组件按 id 画各项）。窗口左栏按这里的顺序列，菜单「设置 ›」的入口也按它列。
// 现在只有「声音」。外观（#371）、快捷键（#239）、时区（#366）、通用设置做好后各加一行；没有内容的页不放入口（#155）。
export const SETTINGS_PAGES: readonly SettingsPage[] = [
  {
    id: 'sound',
    title: '声音',
    items: [
      { id: 'master', title: '提示音', description: '告警、磁带提醒触发时响的总开关，关了画面上的提示照旧' },
      { id: 'volume', title: '音量', description: '提示音的大小' },
      { id: 'preview', title: '试听', description: '试听告警与各档轻提醒' },
    ],
    Page: SoundSettingsPage,
  },
]
