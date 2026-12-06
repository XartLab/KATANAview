// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { limitDeskStocks } from '@katanaview/market/cn-limit-desk'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { LimitDeskView, type LimitDeskProps } from './LimitDeskView'
import { TurnoverForecastView } from './TurnoverForecastView'

beforeAll(() => activateLocale('zh-CN'))

// 最坏情况（AGENTS.md break-ui 的取舍）：12 个题材（超过 8 色）、超长名字与 *ST、超长原因、空原因（其他）、缺首封、一百只票。
const at = (hh: number, mm: number) =>
  Date.parse(`2026-09-30T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+08:00`)
const limitUp = Array.from({ length: 100 }, (_, i) => ({
  symbol: `${String(600000 + i)}.XSHG`,
  name: i === 0 ? '*ST超长简称股份有限公司' : `票${i}`,
  streak: 1 + (i % 4),
  firstSealedAt: i === 5 ? null : at(9, 25) + i * 120_000,
  lastSealedAt: null,
  breaks: i % 3,
}))
const reasons = limitUp.map((row, i) => ({
  symbol: row.symbol,
  reasons: i % 13 === 12 ? '' : `题材${i % 12}+${'很长的原因'.repeat(12)}`,
}))
const stocks = limitDeskStocks({
  limitUp,
  reasons,
  broken: [{ symbol: '300001.XSHE', name: '炸板股', firstSealedAt: at(10, 0) }],
})

const props: LimitDeskProps = {
  stocks,
  asOf: at(15, 0),
  sort: 'count',
  query: '',
  clock: (time) => new Date(time + 8 * 3_600_000).toISOString().slice(11, 19),
}
const render = (extra: Partial<LimitDeskProps> = {}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <LimitDeskView {...props} {...extra} />
    </I18nProvider>,
  )

describe('题材涨停件', () => {
  it('每个题材一张卡，第 9 个起与「其他」是灰色；催化截短、全文在悬停里；缺首封的列进「时点未提供」', () => {
    const html = render()
    const cards = [
      ...html.matchAll(/data-slot="limit-theme-card" data-theme-key="([^"]*)"[^>]*style="--ld-color:([^"]+)"/g),
    ]
    expect(cards).toHaveLength(13)
    expect(cards.at(-1)![1]).toBe('')
    expect(cards.at(-1)![2]).toBe('var(--series-other)')
    expect(cards.filter((card) => card[2] === 'var(--series-other)')).toHaveLength(5)
    expect(html).toContain('其他')
    expect(html).toMatch(/title="题材\d+\+(很长的原因){12}"/)
    expect(html).toContain('…</p>')
    expect(html).toMatch(/时点未提供<\/span>票5/)
    // 100 只涨停里 99 只有首封，加 1 只炸板：100 根条。
    expect(html.match(/data-slot="limit-fall-row"/g)).toHaveLength(100)
    expect(html).toContain('涨停 100 · 炸板 1')
  })

  it('窄格（服务端渲染宽度 0 走最窄一档）没有名字栏，名字写在条头、连板跟在后面，长名截成「…」，全名在读屏名里', () => {
    const html = render()
    expect(html).not.toContain('kc-ld-row-name')
    expect(html).toMatch(/aria-label="\*ST超长简称股份有限公司"/)
    expect(html).toMatch(/data-slot="limit-fall-head"[^>]*>\*ST超… 1板</)
    expect(html).toMatch(/data-slot="limit-fall-head"[^>]*>票1 2板</)
  })

  it('搜不到写原因，不画空卡；炸板只留首封一点', () => {
    expect(render({ query: '找不到的字' })).toContain('没有对得上「找不到的字」的涨停')
    const broken = render({ query: '炸板股' })
    expect(broken).toMatch(/data-status="broken"/)
    expect(broken).toContain('kc-ld-seg is-open')
    expect(broken).not.toContain('kc-ld-seg is-sealed')
  })

  it('停住时顶上写「停在 14:32 · 原因」，卡与瀑布照旧画', () => {
    const html = render({ stale: { at: at(14, 32), reason: { id: 'x', message: '上游超时' } } })
    expect(html).toMatch(/kc-stale-note[^>]*>.*停在 \d{2}:\d{2} · 上游超时/)
    expect(html.match(/data-slot="limit-fall-row"/g)).toHaveLength(100)
  })

  it('没有涨停写空态', () => {
    expect(render({ stocks: [] })).toContain('此刻还没有涨停')
  })
})

describe('预测成交件', () => {
  const row = (status: string, projected: number | null) => ({
    time: at(9, 31),
    clock: '09:31',
    cumAmount: 1.2e10,
    ratio: 0.03,
    projected,
    profileDays: 5,
    status,
    prevTotal: 1e12,
  })
  const render = (rows: ReturnType<typeof row>[]) =>
    renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <TurnoverForecastView rows={rows} prevChange={-0.012} prevRedRate={0.4} />
      </I18nProvider>,
    )
  it('停住时写「停在 … · 原因」，大数照最后一次的写', () => {
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <TurnoverForecastView
          rows={[row('ok', 1.1e12)]}
          stale={{ at: at(14, 32), reason: { id: 'x', message: '上游超时' } }}
          prevChange={null}
          prevRedRate={null}
        />
      </I18nProvider>,
    )
    expect(html).toContain('data-stale=""')
    expect(html).toMatch(/停在 \d{2}:\d{2} · 上游超时/)
    expect(html).toContain('1.10万亿')
  })

  it('开盘太早写「—」与原因，不外推', () => {
    const html = render([row('too_early', null)])
    expect(html).toMatch(/data-slot="turnover-forecast-value"[^>]*>—</)
    expect(html).toContain('开盘太早，暂不估算')
  })
  it('估出来写「估算 · 按近 N 日分时节奏」与比上一交易日；昨日涨停按涨跌上色', () => {
    const html = render([row('ok', 1.1e12)])
    expect(html).toContain('1.10万亿')
    expect(html).toContain('估算 · 按近 5 日分时节奏')
    expect(html).toContain('+10.0%')
    expect(html).toMatch(/data-tone="down"[^>]*>−1.20%/)
  })
})
