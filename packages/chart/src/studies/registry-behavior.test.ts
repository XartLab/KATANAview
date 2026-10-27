// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { computeStudy, STUDIES } from './registry'

// 重构注册表（#1355）用的行为快照：每个定义的静态字段存成 registry-defs.snapshot.txt（用 .txt 是为了不被格式化器改动），每个指标在一组固定的 K 线上算一遍、
// 输出取 FNV-1a 摘要存成 registry-outputs.snapshot.txt。重构前取的快照，重构后不改照过。要有意改指标时重新生成两份文件
// （vitest -u），并在 PR 里说明。

/** 固定种子的伪随机（mulberry32），保证每次的 K 线一样。 */
function random(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 400 根 5 分钟柱，跨一天多；带价位明细、主动买量、柱内 Delta，让要逐笔的指标也有数可算。 */
function fixtureBars(): Bar[] {
  const next = random(1355)
  const bars: Bar[] = []
  let price = 100
  for (let index = 0; index < 400; index++) {
    const open = price
    const close = Math.round((open + (next() - 0.5) * 2) * 4) / 4
    const high = Math.max(open, close) + Math.round(next() * 3) / 4
    const low = Math.min(open, close) - Math.round(next() * 3) / 4
    const levels: number[] = []
    let volume = 0
    let buy = 0
    for (let at = low; at <= high; at += 0.25) {
      const buyVolume = Math.floor(next() * 20)
      const sellVolume = Math.floor(next() * 20)
      const unknown = Math.floor(next() * 3)
      const total = buyVolume + sellVolume + unknown
      levels.push(at, total, 1 + Math.floor(next() * 5), buyVolume, sellVolume)
      volume += total
      buy += buyVolume
    }
    const rows = new Float64Array(levels)
    expect(rows.length % PRICE_VOLUME.stride).toBe(0)
    const time = 1_700_000_000_000 + index * 300_000
    bars.push({
      time,
      open,
      high,
      low,
      close,
      volume,
      buyVolume: buy,
      priceVolumes: rows,
      maxDelta: Math.floor(next() * 30),
      minDelta: -Math.floor(next() * 30),
      lastTime: time + 299_000,
    })
    price = close
  }
  return bars
}

function digest(text: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `${hash.toString(16).padStart(8, '0')}:${text.length}`
}

describe('指标注册表的行为快照（#1355）', () => {
  it('每个定义的 id、title、short、overlay、precision、inputs、needs、range、table', async () => {
    const defs = STUDIES.map((study) => ({
      id: study.id,
      title: study.title,
      short: study.short,
      overlay: study.overlay,
      precision: study.precision,
      inputs: study.inputs,
      needs: typeof study.needs === 'function' ? 'fn' : (study.needs ?? null),
      range: study.range ?? null,
      table: study.table ?? false,
    })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    await expect(JSON.stringify(defs, null, 1)).toMatchFileSnapshot('./registry-defs.snapshot.txt')
  })

  it('每个指标在固定 K 线上的输出不变', async () => {
    const bars = fixtureBars()
    const env = { tick: 0.25, visible: { from: 100, to: 399 } }
    const digests: Record<string, string> = {}
    for (const study of [...STUDIES].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)))
      digests[study.id] = digest(JSON.stringify(computeStudy(study, bars, undefined, env)))
    await expect(JSON.stringify(digests, null, 1)).toMatchFileSnapshot('./registry-outputs.snapshot.txt')
  })
})
