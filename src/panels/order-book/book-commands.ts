// SPDX-License-Identifier: AGPL-3.0-only
// 跟 DOM 一样，设置里的回中只改变眼下的滚动位置。
export const bookCenters = new Map<string, () => void>()
