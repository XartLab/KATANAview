// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { HISTORY } from './fixtures/btcusdt-1m'
import { open } from './support'

// 量比的盘中折算跟着时钟走（#2715 评审 P2）：没有新行情、没有操作、倒计时关着时，引擎也要按整分自己重算，并经 subscribeStudyClock
// 通知宿主重读图例。数据是录下的 BTCUSDT 1 分钟行情（e2e/fixtures/btcusdt-1m.ts），把它当日 K 用（intervalMs 给一天）：
// 量比只看最后一根的日期是不是「今天」。规则给 UTC、交易时段 00:00–23:59（全天 1439 分钟），时钟装在最后一根那天的 23:57:30，
// 这时在折算（已过 1437 分钟）；往前拨 120 秒过了 23:59，已交易分钟满了，不再折算。

const last = HISTORY[HISTORY.length - 1]
const day = new Date(last.time).toISOString().slice(0, 10)

test('chart-volume-ratio 时钟到整分自己重算并通知宿主，收盘后图例不再写折算中', async ({ page }) => {
  await page.clock.install({ time: Date.parse(`${day}T23:57:30Z`) })
  await open(page, {
    intervalMs: 86_400_000,
    lastPrice: { countdown: false },
    market: { priceLimitPercent: null, timeZone: 'UTC', tradingSessions: [{ from: '00:00', to: '23:59' }] },
  })
  const first = await page.evaluate(async () => {
    const chart = window.harness.chart!
    chart.setStudies([{ id: 'vr', type: 'volume-ratio' }])
    await window.harness.frames(2)
    const notes: (string | null)[] = []
    ;(window as unknown as { clockNotes: (string | null)[] }).clockNotes = notes
    chart.subscribeStudyClock(() => notes.push(chart.studyReadout(null)[0].note))
    return chart.studyReadout(null)[0].note
  })
  expect(first).toBe('Projected · 1437 min elapsed')
  await page.clock.runFor(120_000)
  const notes = await page.evaluate(() => (window as unknown as { clockNotes: (string | null)[] }).clockNotes)
  // 23:58 一次（还在折算，已过 1438 分钟）、23:59 一次（满了，没有说明）。
  expect(notes).toEqual(['Projected · 1438 min elapsed', null])
})
