// SPDX-License-Identifier: AGPL-3.0-only

// 时间轴标记的聚簇（XartLab/KATANAview#2189 第 5 节的后续：K 线密、图窄时相邻几天的标记互相盖住，悬停与点击都对不上）。
// 思路参照（只读、没有搬代码）：
// - TradingView 的事件与时间轴标记在空间不够时并成一个带数字的气泡，点开再列出每一项（Charting Library 文档「Marks」，2026-11-27 读）。
// - TSP（tick-stock-panel，MIT，提交 ecf77913d86c937c511470e2af3c51db53b00d8f，2026-12-17 读）没有新闻标记：
//   frontend/src/components/charts/LightweightDaily.tsx 的事件标记同一天只留优先级最高的一个，
//   frontend/src/components/charts/ChartAnnotations.ts 的价签按 labelPriority 排序、离已放下的不到 12px 就不画。都是「丢掉」，
//   这里不丢：挤不下的并成一簇，数字是合计，点开逐项列出。
// 纯函数：只认 x 像素与最小间距，不碰画布，单测见 mark-clusters.test.ts。

/** 一簇：输入里第 start 到第 end 个（含两头，按输入顺序），画在 x（这一簇两头的中点）。 */
export type MarkCluster = { start: number; end: number; x: number }

/**
 * 把按 x 升序的一串标记并成簇，保证画出来的相邻两簇中心相距不小于 gap（恰好等于 gap 不并）。
 * 做法是自下而上的合并：每次挑相距最近、且小于 gap 的相邻两簇并起来，新簇画在两头的中点，直到没有挨得太近的。
 * 只看相对距离，所以平移整张图（所有 x 加同一个数）分簇不变；放大或图变宽，间距变大，簇自己拆开。
 * xs 不是升序、gap 不是正数时按原样一项一簇返回（调用方的错，不猜）。
 */
export function clusterMarks(xs: readonly number[], gap: number): MarkCluster[] {
  const clusters: MarkCluster[] = xs.map((x, index) => ({ start: index, end: index, x }))
  if (!(gap > 0) || xs.some((x, index) => index > 0 && x < xs[index - 1])) return clusters
  for (;;) {
    let best = -1
    let nearest = gap
    for (let k = 0; k + 1 < clusters.length; k++) {
      const distance = clusters[k + 1].x - clusters[k].x
      if (distance < nearest) {
        nearest = distance
        best = k
      }
    }
    if (best < 0) return clusters
    const left = clusters[best]
    const right = clusters[best + 1]
    clusters.splice(best, 2, { start: left.start, end: right.end, x: (xs[left.start] + xs[right.end]) / 2 })
  }
}
