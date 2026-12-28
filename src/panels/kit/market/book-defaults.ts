// SPDX-License-Identifier: AGPL-3.0-only
// 对应 KatanaUI type.scale 的 body 和 data 档（2026-12-22）。预设与画布设置存整数像素，0 跟随画布默认字号。
export const BOOK_TEXT = { body: 13, data: 12, auto: 0 } as const
// OpenMarket 期货订单簿的方向色（#2983，2026-12-22）。在报价、DOM 和新增减少图上均可另选颜色。
export const BOOK_COLORS = { bid: '#de8567', ask: '#dbdbdb' } as const
// OpenMarket 订单簿设置中四组五级色阶的实测色值（2026-12-22，#2983）。
export const BOOK_RAMPS: Record<string, string[]> = {
  default: ['#453781', '#2d6583', '#3cbb75', '#8bd050', '#e3ee1b'],
  sunset: ['#4b251e', '#c84e29', '#f0a04b', '#fced86', '#ffffff'],
  ocean: ['#003366', '#004080', '#1b6f93', '#39a9d9', '#6ccff6'],
  storm: ['#1c1e1f', '#007f99', '#2ebf8c', '#ffe600', '#ffffff'],
}
export const BOOK_SWATCHES = Object.fromEntries(
  Object.entries(BOOK_RAMPS).map(([id, colors]) => [id, 'linear-gradient(to right,' + colors.join(',') + ')']),
)

// 内嵌和拆出的 DOM 读同一组设置，独有字段才加前缀。
export const sharedBookKey = (key: string) => key === 'linkPriceAxis' || key === 'units' || key === 'grouping'
export const domKey = (key: string) => (sharedBookKey(key) ? key : 'dom_' + key)
