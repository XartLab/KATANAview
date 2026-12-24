// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { SentimentView } from './adapters/SentimentView'
import { ashareTools } from './ashare-tools'
import { EMOTION_LEVELS, emotionLevelIndex, emotionLevelNames, levelTextExpression } from './emotion-levels'
import { sentimentCompare } from './sentiment-compare'
import { runTransform } from './vega/run-transform'

// 情绪温度的今昨四项与档名（#3115）：今列取 cn.sentiment 分数那天（盘中也有），昨列取每日汇总的前一个交易日（按日期认，不按位置），缺了写「—」带原因；
// 同一个 emotionLabel 在件上、报头条与情绪表（levelText 表达式）是同一个名字。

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

  it('市场宽度的情绪温度：今列与分数同一张 cn.sentiment，昨列取每日汇总，交易日都跟看板的 /tradeDate 走', () => {
    const tool = ashareTools.find((item) => item.id === 'cn-market-breadth')!
    const gauge = tool.definition.components.find((item) => item.component === 'Sentiment')!
    const sentiment = {
      '@call': 'query',
      args: { dataset: 'cn.sentiment', params: { date: { '@path': '/tradeDate' } } },
    }
    expect(gauge.sentiment).toEqual(sentiment)
    expect(gauge.score).toMatchObject({ args: { table: sentiment, column: 'emotionScore' } })
    expect(gauge.digest).toEqual({
      '@call': 'query',
      args: { dataset: 'cn.dailyDigest', params: { date: { '@path': '/tradeDate' }, days: 2 } },
    })
    expect(gauge.level).toMatchObject({ '@call': 'field', args: { column: 'emotionLabel' } })
  })
})

describe('一个分数只有一套档名', () => {
  it('件头上的档名、色带下的五个名字与报头条 / 情绪表的 levelText 是同一个字', async () => {
    const expression = levelTextExpression((text) => JSON.stringify(text))
    // 报头条与情绪表的档名是 transform 现算的（ashare-tools.ts 的 levelText）：照真的变换跑一遍。
    const table = await runTransform(
      EMOTION_LEVELS.map((key) => ({ emotionLabel: key })),
      [{ calculate: expression, as: 'levelText' }],
    )
    const levelText = ({ emotionLabel }: { emotionLabel: string }) =>
      String(table.rows.find((item) => item.emotionLabel === emotionLabel)?.levelText)
    const names = emotionLevelNames()
    for (const [index, key] of EMOTION_LEVELS.entries()) {
      const html = render({ score: 50, level: emotionLevelIndex(key, 50) })
      expect(html).toContain(`--kc-sentiment-level:&quot;${levelText({ emotionLabel: key })}&quot;`)
      expect(html).toContain(`data-level="${index}"`)
      for (const name of names) expect(html).toContain(`<span>${name}</span>`)
    }
    expect(names).toEqual(['弱势', '偏弱', '震荡', '偏强', '强势'])
  })

  it('没给 emotionLabel 时按出厂切点从分数算（30 / 45 / 55 / 70），不按件自带的每档 20 分', () => {
    expect([29, 30, 44, 45, 54, 55, 69, 70].map((score) => emotionLevelIndex(undefined, score))).toEqual([
      0, 1, 1, 2, 2, 3, 3, 4,
    ])
    expect(render({ score: 25, level: 0 })).toContain('--kc-sentiment-band:30fr 15fr 10fr 15fr 30fr')
  })
})
