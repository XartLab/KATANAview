// SPDX-License-Identifier: AGPL-3.0-only
// 主进程与预加载脚本之间的频道名。
export const IPC_SERVICE = 'katana.service'
export const IPC_SERVICE_CHANGED = 'katana.service-changed'
// 界面换了主题：{ scheme: 'light' | 'dark', background: '#rrggbb' }（window-appearance.ts 校验）。
export const IPC_APPEARANCE = 'katana.appearance'
