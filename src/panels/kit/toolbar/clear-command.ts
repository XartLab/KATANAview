// SPDX-License-Identifier: AGPL-3.0-only
// 画家收到的清空命令。单独一个文件：画家在 Worker 里跑，不能经 freeze-clear（它带快捷键表与 React）。
export const CLEAR_COMMAND = 'clear'
