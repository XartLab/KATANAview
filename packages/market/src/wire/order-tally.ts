// SPDX-License-Identifier: AGPL-3.0-only
// 单笔大小的算法只有图表包那一份；服务不能直接依赖图表包，从这里取。它是市场包唯一引入的图表包运行时代码（依赖规则 market-chart-types-only）。
export { orderTally, type Order, type OrderTally } from '@katanaview/chart/order-tally'
