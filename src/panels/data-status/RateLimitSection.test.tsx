// SPDX-License-Identifier: AGPL-3.0-only
// 「限速排队」一格与详情里的「限速」一段（#3002）：排队、冷却、共用上游、读不到快照各写什么；英文界面里没有汉字（上游名与原因原文除外，它们是服务给的）。
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { RateLimiter } from '../../connections/sources/data-status'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { Row } from './data-status-model'
import { messages as english } from './locales/en.po'
import { RateLimitSection } from './RateLimitSection'
import { RateQueueCell } from './RateQueueCell'

afterEach(async () => {
  await activateLocale('zh-CN')
})

const limiter = (patch: Partial<RateLimiter> = {}): RateLimiter => ({
  id: 'ashare:tencent',
  source: 'ashare',
  upstream: 'Tencent',
  datasets: ['ohlcv-1m', 'ohlcv-1d', 'cn.snapshot', 'cn.indices'],
  rpm: 60,
  burst: 1,
  tokens: 0,
  queued: 3,
  inflight: 1,
  oldestWaitMs: 4200,
  etaMs: 11_200,
  cooling: null,
  minute: { sent: 12, limited: 8, rejected: 0, remaining: 48 },
  ...patch,
})
const cooling = limiter({
  queued: 0,
  etaMs: 0,
  oldestWaitMs: null,
  cooling: { remainingMs: 39_100, cause: 'rate_limited', reason: 'HTTP 429', failures: 3 },
  minute: { sent: 3, limited: 0, rejected: 2, remaining: 57 },
})
const row: Row = {
  kind: 'declared',
  id: 'declared|ashare|ohlcv-1d',
  source: 'ashare',
  name: 'A',
  schema: 'ohlcv-1d',
  how: { type: 'table' },
}

const render = (node: ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const textOf = (html: string) => html.replace(/<[^>]*>/g, '')

describe('限速排队一格', () => {
  it('排着队：几条、约几秒，悬停写最早一条等了多久', () => {
    const html = render(<RateQueueCell limiter={limiter()} unavailable={null} />)
    expect(textOf(html)).toBe('3 条 · 约 12 秒')
    expect(html).toContain('data-queue="queued"')
    expect(html).toContain('最早一条已等 5 秒')
  })
  it('冷却：琥珀标签（不是红绿）写还几秒，悬停写原因', () => {
    const html = render(<RateQueueCell limiter={cooling} unavailable={null} />)
    expect(textOf(html)).toBe('冷却 · 还 40 秒')
    expect(html).toContain('data-tone="warn"')
    expect(html).toContain('上游限频，连续 3 次失败（HTTP 429）')
  })
  it('空闲、没对上、读不到都写「—」，悬停分得清是哪一种', () => {
    const idle = render(<RateQueueCell limiter={limiter({ queued: 0, etaMs: 0 })} unavailable={null} />)
    expect(textOf(idle)).toBe('—')
    expect(idle).toContain('空闲（每分钟最多 60 次）')
    expect(render(<RateQueueCell limiter={null} unavailable={null} />)).toContain('没有登记限频器')
    expect(render(<RateQueueCell limiter={limiter()} unavailable="读不到" />)).toContain('title="读不到"')
  })
})

describe('详情里的限速', () => {
  it('令牌条跟着桶走：分钟计数不变，空桶与攒了半个看得出来', () => {
    const bar = (tokens: number) =>
      render(<RateLimitSection row={row} limiter={limiter({ tokens })} unavailable={null} />)
    expect(textOf(bar(0))).toContain('0 / 1')
    expect(textOf(bar(0.5))).toContain('0.5 / 1')
    expect(bar(0.5)).toContain('aria-valuenow="0.5"')
    // 0.99 个还不够发一次，不写成 1。
    expect(textOf(bar(0.99))).toContain('0.9 / 1')
    expect(textOf(bar(1))).toContain('1 / 1')
  })
  it('频率、额度余量、排队与预计等待、最近一分钟、共用上游', () => {
    const text = textOf(render(<RateLimitSection row={row} limiter={limiter()} unavailable={null} />))
    expect(text).toContain('每分钟最多 60 次，逐个发出')
    expect(text).toContain('最近 60 秒还能发 48 / 60 次')
    expect(text).toContain('3 条，最早一条已等 5 秒 · 预计还要约 12 秒')
    expect(text).toContain('发出 12 次 · 被限 8 次（被限：发出前等过限频）')
    expect(text).toContain('没在冷却')
    expect(text).toContain('与 3 个数据集共用这个上游的额度（ohlcv-1m, cn.snapshot, cn.indices）')
  })
  it('冷却：原因的说法加原文、冷却中拒掉几次', () => {
    const text = textOf(render(<RateLimitSection row={row} limiter={cooling} unavailable={null} />))
    expect(text).toContain('冷却 · 还 40 秒上游限频，连续 3 次失败HTTP 429')
    expect(text).toContain('冷却中拒掉 2 次')
  })
  it('没对上限频器、读不到快照：写原因，不出数', () => {
    expect(textOf(render(<RateLimitSection row={row} limiter={null} unavailable={null} />))).toContain('没有登记限频器')
    const text = textOf(render(<RateLimitSection row={row} limiter={limiter()} unavailable="读不到快照" />))
    expect(text).toContain('读不到快照')
    expect(text).not.toContain('48 / 60')
  })
  it('英文界面里除了服务给的上游名与原文，一个汉字都没有', async () => {
    await activateLocale('en')
    i18n.load('en', english)
    const text = textOf(
      render(
        <>
          <RateQueueCell limiter={cooling} unavailable={null} />
          <RateQueueCell limiter={limiter()} unavailable={null} />
          <RateLimitSection row={row} limiter={limiter()} unavailable={null} />
          <RateLimitSection row={row} limiter={cooling} unavailable={null} />
        </>,
      ),
    )
    expect(text).toContain('Cooling · 40 s left')
    expect(text).toContain('3 queued · ~12 s')
    expect(text).not.toMatch(/[一-鿿]/)
  })
})
