// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { EmphasisProvider } from '@katana-ui/react'
import { I18nProvider } from '@lingui/react'
import { chromium, expect as expectPage } from '@playwright/test'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { SentimentView } from './adapters/SentimentView'
import { ashareTools } from './ashare-tools'
import { EMOTION_LEVELS, emotionLevelIndex } from './emotion-levels'
import { sentimentCompare } from './sentiment-compare'
import { EMOTION_DIMENSIONS, EmotionRadarView } from './adapters/EmotionRadarView'

// 情绪温度的今昨四项与档名（#3115）：今列取 cn.sentiment 分数那天（盘中也有），昨列取每日汇总的前一个交易日（按日期认，不按位置），缺了写「—」带原因；

beforeAll(() => activateLocale('zh-CN'))

const row = (date: string, limitUp: number | null, missing = '') => ({
  date,
  limitUp,
  limitDown: limitUp === null ? null : 3,
  broken: limitUp === null ? null : 9,
  sealRate: limitUp === null ? null : 0.8,
  missing,
})

const render = (props: Parameters<typeof SentimentView>[0]) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <SentimentView {...props} />
    </I18nProvider>,
  )

/** 件今昨表里一格的字：data-key 那一行、data-col 那一列。 */
const cell = (html: string, key: string, col: 'today' | 'yesterday') =>
  new RegExp(`data-key="${key}".*?data-col="${col}"[^>]*>([^<]*)<`).exec(html)?.[1]

/** 今列的来源：cn.sentiment 那天一行（query 已把封板率换成小数，同每日汇总）。 */
const live = (date: string, limitUp: number) => ({ rows: [row(date, limitUp)] })
const digest = (...rows: ReturnType<typeof row>[]) => ({ rows })

describe('情绪温度的今昨四项', () => {
  it('全景与情绪独立横排能看见五段色带，盘中报头矮格能指到今昨四项', async () => {
    const browser = await chromium.launch(
      process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {},
    )
    try {
      const page = await browser.newPage()
      const stats = sentimentCompare(live('2026-09-14', 52), digest(row('2026-09-11', 40)))
      const gauge = renderToStaticMarkup(
        <I18nProvider i18n={i18n}>
          <EmphasisProvider value="hero">
            <SentimentView score={57} level={3} basis="规则评分 · 未历史校准" {...stats} />
          </EmphasisProvider>
        </I18nProvider>,
      )
      const standalone = render({ score: 57, level: 3, basis: '规则评分 · 未历史校准', ...stats })
      await page.setContent(`<!doctype html><div class="kc-board is-desk"><div class="kc-board-tile is-masthead" style="width:100%">
        <div class="kc-board-tile-body"><div class="kc-an"><div class="kc-an-view"><div style="display:contents">
          <div class="kc-an-stack is-row"><div class="kc-an-slot"><div></div></div>
            <div class="kc-an-slot"><div style="display:contents">${gauge}</div></div></div>
        </div></div></div></div></div></div>
        <div class="kc-an"><div class="kc-an-view"><div style="display:contents">
          <div class="kc-an-stack is-row"><div class="kc-an-slot">市场全景</div>
            <div class="kc-an-slot"><div style="display:contents">${standalone}</div></div></div>
        </div></div></div>`)
      const ui = new URL(import.meta.resolve('@katana-ui/react/ui.css'))
      for (const file of [
        new URL(import.meta.resolve('@katana-ui/tokens/tokens.css')),
        new URL('theme/cn-sentiment.css', ui),
        ...['base', 'analysis', 'board', 'theme-focus'].map(
          (name) => new URL(`../styles/${name}.css`, import.meta.url),
        ),
      ]) {
        await page.addStyleTag({ content: readFileSync(file, 'utf8') })
      }
      // 默认盘中报头占 24 行中的 3 行，覆盖笔记本与审查复现的 900px 高网格。
      for (const height of [75, 92, 108, 131]) {
        await page.locator('.kc-board-tile').evaluate((tile, h) => (tile.style.height = `${h}px`), height)
        const masthead = page.locator('.is-masthead')
        await expectPage(masthead.getByRole('table')).toBeInViewport({ ratio: 1 })
        const cells = await masthead.locator('tbody td').evaluateAll((items) =>
          items.map((item) => {
            const { x, y, width, height } = item.getBoundingClientRect()
            return item.contains(document.elementFromPoint(x + width / 2, y + height / 2))
          }),
        )
        expect(cells, `报头高 ${height}px`).toEqual(Array(8).fill(true))
      }
      const panel = page.locator('body > .kc-an')
      for (const width of [760, 1366]) {
        await page.setViewportSize({ width, height: 900 })
        const segments = await panel
          .locator('.k-sentiment-seg')
          .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().width))
        expect(segments, `独立面板宽 ${width}px`).toHaveLength(5)
        expect(Math.min(...segments), `独立面板宽 ${width}px`).toBeGreaterThan(0)
        const lines = await panel.locator('.k-sentiment-basis').evaluate((item) => {
          const range = document.createRange()
          range.selectNodeContents(item)
          return new Set(Array.from(range.getClientRects(), (rect) => rect.top)).size
        })
        expect(lines).toBe(1)
      }
    } finally {
      await browser.close()
    }
  }, 30_000)

  it('今列取 cn.sentiment 那天，昨列取每日汇总的前一个交易日（跨周末），封板率按百分数写', () => {
    // 2026-09-14 是周一，前一个交易日是 09-11（周五）；汇总里另有一行更早的 09-10 不该被挑上，汇总里 09-14 的行也不用。
    const { today, yesterday } = sentimentCompare(
      live('2026-09-14', 52),
      digest(row('2026-09-10', 11), row('2026-09-11', 40), row('2026-09-14', 99)),
    )
    expect(today).toEqual({ limitUp: 52, limitDown: 3, sealRate: 80, broken: 9 })
    expect(yesterday).toEqual({ limitUp: 40, limitDown: 3, sealRate: 80, broken: 9 })
    const html = render({ score: 60, level: 3, today, yesterday })
    expect(cell(html, 'limitUp', 'today')).toBe('52')
    expect(cell(html, 'limitUp', 'yesterday')).toBe('40')
    expect(cell(html, 'sealRate', 'today')).toBe('80.0%')
    expect(cell(html, 'sealRate', 'yesterday')).toBe('80.0%')
  })

  it('回放日没有总分时仍显示当日与中秋休市前的四项', () => {
    const stats = sentimentCompare(live('2026-09-28', 12), digest(row('2026-09-24', 7), row('2026-09-28', 99)))
    const html = render({ score: null, level: null, lack: { kind: 'past', detail: '缺少快照' }, ...stats })
    expect(html).toContain('往日没有')
    expect(cell(html, 'limitUp', 'today')).toBe('12')
    expect(cell(html, 'limitUp', 'yesterday')).toBe('7')
  })

  it('盘中：每日汇总只到昨天、没有今天的行，今列照样有数', () => {
    const { today, yesterday } = sentimentCompare(
      live('2026-09-14', 52),
      digest(row('2026-09-10', 11), row('2026-09-11', 40)),
    )
    expect(today.limitUp).toBe(52)
    expect(yesterday.limitUp).toBe(40)
  })

  it('存档缺了前一个交易日：昨列四项写「—」并带原因，不拿更早的一天凑', () => {
    const { today, yesterday } = sentimentCompare(live('2026-09-14', 52), digest(row('2026-09-10', 11)))
    expect(today.limitUp).toBe(52)
    expect(yesterday.limitUp).toEqual({ value: null, reason: expect.stringContaining('2026-09-11') })
    const html = render({ score: 60, level: 3, today, yesterday })
    for (const key of ['limitUp', 'limitDown', 'sealRate', 'broken']) expect(cell(html, key, 'yesterday')).toBe('—')
    expect(html).toContain('前一个交易日 2026-09-11')
  })

  it('那天的行在、数是空的：写「—」，原因用行里的 missing；汇总取不到：昨列写取不到的原因', () => {
    const { yesterday } = sentimentCompare(live('2026-09-14', 52), digest(row('2026-09-11', null, '那天没存档')))
    expect(yesterday.broken).toEqual({ value: null, reason: '那天没存档' })
    const failed = sentimentCompare(live('2026-09-14', 52), { rows: [], failure: '服务没连上' })
    expect(failed.today.limitUp).toBe(52)
    expect(failed.yesterday.limitUp).toEqual({ value: null, reason: '服务没连上' })
  })

  it('全景与情绪的今列跟分数同源，昨列取每日汇总，两列都跟回放日走', () => {
    const tool = ashareTools.find((item) => item.id === 'cn-desk-pulse')!
    const gauge = tool.definition.components.find((item) => item.component === 'Sentiment')!
    const sentiment = {
      '@call': 'query',
      args: { dataset: 'cn.sentiment', params: { date: { '@path': '/tradeDate' } } },
    }
    expect(gauge.rows).toEqual(sentiment)
    expect(gauge.score).toMatchObject({ args: { table: sentiment, column: 'emotionScore' } })
    expect(gauge.digest).toEqual({
      '@call': 'query',
      args: { dataset: 'cn.dailyDigest', params: { date: { '@path': '/tradeDate' }, days: 2 } },
    })
    expect(gauge.level).toMatchObject({ '@call': 'field', args: { column: 'emotionLabel' } })
  })
})

describe('一个分数只有一套档名', () => {
  it('温度件按来源档位显示，与默认雷达同名，即使分数落在另一档', () => {
    const names = ['弱势', '偏弱', '震荡', '偏强', '强势']
    for (const [index, key] of EMOTION_LEVELS.entries()) {
      const html = render({ score: 50, level: emotionLevelIndex(key, 50) })
      const values = Object.fromEntries(EMOTION_DIMENSIONS.map((dim) => [dim, [20, 35, 50, 60, 80][index]!]))
      const radar = renderToStaticMarkup(
        <I18nProvider i18n={i18n}>
          <EmotionRadarView values={values} tuning="" />
        </I18nProvider>,
      )
      expect(radar).toContain(`>${names[index]}<`)
      expect(html).toContain(`--kc-sentiment-level:&quot;${names[index]}&quot;`)
      expect(html).toContain(`data-level="${index}"`)
      for (const name of names) expect(html).toContain(`<span>${name}</span>`)
    }
  })

  it('没给 emotionLabel 时按出厂切点从分数算（30 / 45 / 55 / 70），不按件自带的每档 20 分', () => {
    expect([29, 30, 44, 45, 54, 55, 69, 70].map((score) => emotionLevelIndex(undefined, score))).toEqual([
      0, 1, 1, 2, 2, 3, 3, 4,
    ])
    expect(render({ score: 25, level: 0 })).toContain('--kc-sentiment-band:30fr 15fr 10fr 15fr 30fr')
  })
})
