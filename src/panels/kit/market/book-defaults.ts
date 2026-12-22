// SPDX-License-Identifier: AGPL-3.0-only
// 对应 KatanaUI type.scale 的 body 和 data 档（2026-12-22）。预设与画布设置存整数像素，0 跟随画布默认字号。
export const BOOK_TEXT = { body: 13, data: 12, auto: 0 } as const
// OpenMarket 期货订单簿的方向色（#2983，2026-12-22）。在报价、DOM 和新增减少图上均可另选颜色。
export const BOOK_COLORS = { bid: '#de8567', ask: '#dbdbdb' } as const
