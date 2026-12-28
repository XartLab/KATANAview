// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { clusterMarks } from './mark-clusters'

const spans = (xs: number[], gap: number) => clusterMarks(xs, gap).map(({ start, end }) => [start, end])

describe('时间轴标记聚簇（clusterMarks）', () => {
  it('单个：一簇，画在它自己的 x', () => {
    expect(clusterMarks([42], 20)).toEqual([{ start: 0, end: 0, x: 42 }])
  })
  it('空的：没有簇', () => {
    expect(clusterMarks([], 20)).toEqual([])
  })
  it('全部重叠：并成一簇，画在两头的中点', () => {
    expect(clusterMarks([100, 104, 108, 112], 20)).toEqual([{ start: 0, end: 3, x: 106 }])
    expect(clusterMarks([50, 50, 50], 20)).toEqual([{ start: 0, end: 2, x: 50 }])
  })
  it('恰好等于间距不并，差一点就并', () => {
    expect(spans([0, 20, 40], 20)).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
    ])
    expect(spans([0, 19.99], 20)).toEqual([[0, 1]])
  })
  it('间距够的都不并（放大或图变宽时簇自己拆开）', () => {
    const xs = [0, 8, 16, 24, 32]
    expect(spans(xs, 10)).toHaveLength(3)
    expect(
      spans(
        xs.map((x) => x * 3),
        10,
      ),
    ).toHaveLength(5)
  })
  it('先并最近的一对：近的两个先成簇，远一点的单个留着', () => {
    expect(spans([0, 4, 17], 15)).toEqual([
      [0, 1],
      [2, 2],
    ])
    expect(spans([0, 13, 17], 15)).toEqual([
      [0, 0],
      [1, 2],
    ])
  })
  it('画出来的相邻两簇中心相距都不小于间距（逐根挨着的 60 个，柱距 3px）', () => {
    const xs = Array.from({ length: 60 }, (_, index) => index * 3)
    const clusters = clusterMarks(xs, 24)
    for (let k = 1; k < clusters.length; k++) expect(clusters[k].x - clusters[k - 1].x).toBeGreaterThanOrEqual(24)
    // 每一个都恰好在一簇里，按顺序首尾相接。
    expect(clusters[0].start).toBe(0)
    expect(clusters.at(-1)!.end).toBe(59)
    for (let k = 1; k < clusters.length; k++) expect(clusters[k].start).toBe(clusters[k - 1].end + 1)
  })
  it('平移不改分簇：所有 x 加同一个数，簇一样、中心跟着挪', () => {
    const xs = [3, 9, 30, 33, 70, 71, 72, 120]
    const a = clusterMarks(xs, 20)
    const b = clusterMarks(
      xs.map((x) => x - 517.25),
      20,
    )
    expect(b.map(({ start, end }) => [start, end])).toEqual(a.map(({ start, end }) => [start, end]))
    b.forEach((cluster, k) => expect(cluster.x).toBeCloseTo(a[k].x - 517.25, 9))
  })
  it('x 不是升序、间距不是正数：不猜，一项一簇', () => {
    expect(spans([10, 0], 20)).toEqual([
      [0, 0],
      [1, 1],
    ])
    expect(spans([0, 1], 0)).toEqual([
      [0, 0],
      [1, 1],
    ])
  })
})
