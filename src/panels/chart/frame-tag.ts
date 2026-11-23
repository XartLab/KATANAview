// SPDX-License-Identifier: AGPL-3.0-only
import { parseFrame } from '@katanaview/market/frames'

/**
 * 时间周期在按钮、图例、菜单上的写法，照 TradingView：5m、1h、D、2D、W、1M（2026-10-17 评审定，TradingView 的周期按钮就是这么写的）。
 * 分钟小写 m、月大写 M，不再用 M5 这种「M + 数字」：「M5」的 M 容易当成月，跟底部范围条的「1M」（一个月）打架。
 * 周期 id（M5、H1、MN……）是存档与代码里的名字，不变；这里只管显示。不认识的 id 原样返回。
 */
export function frameTag(id: string): string {
  const frame = parseFrame(id)
  if (!frame) return id
  const { unit, n } = frame
  switch (unit) {
    case 'S':
      return `${n}s`
    case 'M':
      return `${n}m`
    case 'H':
      return `${n}h`
    case 'D':
      return n === 1 ? 'D' : `${n}D`
    case 'W':
      return n === 1 ? 'W' : `${n}W`
    case 'MN':
      return n === 12 ? '1Y' : `${n}M`
  }
}
