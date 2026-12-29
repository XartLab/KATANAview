// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { ReadoutCard } from '../adapters/ReadoutCard'
import { formatValue, unavailable } from '../format'
import { serverProblem } from '../../i18n/problem'
import { PulseView } from '../adapters/PulseView'
import { SentimentView } from '../adapters/SentimentView'
import { headlineSegments } from '../headline'
import { HeadlineView } from './HeadlineView'
import { createReasonSink, ReasonGroupContext, StaleGroupContext } from './reason-group'
import { ReasonLine } from './ReasonGroup'

// 一组读数取不到的原因只写一次（第 98 轮审查：单开「市场状态」整表取不到时 9 项各写一遍，一排读数卡取自同一张表时也各写一遍）。
// 组的收集靠 layout effect，服务端渲染里不跑：这里分开测三件事——组怎么合原因（纯的）、件在组里不自己写、
// 件不在组里自己写一次且数的位置是「—」。组在浏览器里合起来的样子见 PR 里的截图与浏览器断言。

const render = (node: ReactNode) =>
  renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>).replaceAll('<!-- -->', '')
const TIMEOUT = '上游超时，60 秒后重试'
const OTHER = '上游超时，5 秒后重试'
/** 用户看得到的字里出现几次（不算 title 这类属性：原因那一行的 title 是全文，给悬停看）。 */
const count = (html: string, text: string) => html.replace(/<[^>]*>/g, '').split(text).length - 1

describe('一组读数的原因', () => {
  it('同一条原因只算一次，按件挂上的先后；件拿走或取到了，原因跟着去掉', () => {
    const sink = createReasonSink()
    let changes = 0
    sink.subscribe(() => changes++)
    sink.set('sh', [OTHER])
    sink.set('breadth', [TIMEOUT])
    sink.set('pools', [TIMEOUT])
    sink.set('seal', [TIMEOUT])
    expect(sink.reasons()).toEqual([OTHER, TIMEOUT])
    // 没变就不重画（同一个数组）。
    const before = sink.reasons()
    sink.set('amount', [TIMEOUT])
    expect(sink.reasons()).toBe(before)
    expect(changes).toBe(2)
    sink.set('sh', [])
    expect(sink.reasons()).toEqual([TIMEOUT])
    for (const id of ['breadth', 'pools', 'seal', 'amount']) sink.remove(id)
    expect(sink.reasons()).toEqual([])
  })

  it('读数卡不在组里：数的位置写「—」，原因在卡里写一次', () => {
    const html = render(<ReadoutCard label="涨停数" value={formatValue(unavailable(TIMEOUT), 'number')} />)
    expect(html).toMatch(/data-slot="metric-value"><span[^>]*>—</)
    expect(count(html, TIMEOUT)).toBe(1)
    expect(html).toContain('is-unavailable')
  })

  it('在组里：读数卡与结论句数的位置写「—」，自己不写原因（交给组）', () => {
    const sink = createReasonSink()
    const html = render(
      <ReasonGroupContext value={sink}>
        <ReadoutCard label="2 板及以上" value={formatValue(unavailable(TIMEOUT), 'number')} />
        <ReadoutCard label="1 进 2 晋级率" value={formatValue(unavailable(TIMEOUT), 'percent')} />
        <HeadlineView
          segments={headlineSegments([
            { value: unavailable(TIMEOUT), format: 'number' },
            ' / ',
            { value: unavailable(TIMEOUT), format: 'number' },
          ])}
        />
      </ReasonGroupContext>,
    )
    expect(count(html, TIMEOUT)).toBe(0)
    expect(html.match(/>—</g)?.length).toBe(4)
  })

  it('原因那一行：几条并排，title 是全文（报头里一行放不下时悬停看全文）', () => {
    const html = render(<ReasonLine reasons={[OTHER, TIMEOUT]} />)
    expect(html).toContain(`title="${OTHER}\n${TIMEOUT}"`)
    expect(count(html, TIMEOUT)).toBe(1)
    expect(count(html, OTHER)).toBe(1)
    expect(render(<ReasonLine reasons={[]} />)).toBe('')
  })

  // #2869：窄格子里中文任意两字之间都能折，会折成「…60 秒后重」/「试」。按标点切段，短的一段是一个行内块（样式里放不下整段换行），
  // 长的一段照常折；拿掉切段，这条就红。折行的样子在浏览器里量（PR 里的截图）。
  it('原因按标点切段：表名、原因、「60 秒后重试」各是一段，长的一段不包，时刻不拆', () => {
    const clauses = (html: string) =>
      [...html.matchAll(/<span class="kc-an-reason-clause">([^<]*)<\/span>/g)].map((match) => match[1])
    expect(clauses(render(<ReasonLine reasons={['市场宽度：上游超时，60 秒后重试']} />))).toEqual([
      '市场宽度：',
      '上游超时，',
      '60 秒后重试',
    ])
    const long = '市场宽度：上游接口返回的数据格式与约定不一致需要等适配，60 秒后重试'
    const html = render(<ReasonLine reasons={[long]} />)
    expect(clauses(html)).toEqual(['市场宽度：', '60 秒后重试'])
    expect(count(html, long)).toBe(1)
    // 英文：冒号、逗号后面跟空格才切，空格留在段外；「14:32」不拆。
    expect(clauses(render(<ReasonLine reasons={['Market breadth: stalled at 14:32, retry in 60 s']} />))).toEqual([
      'Market breadth:',
      'stalled at 14:32,',
      'retry in 60 s',
    ])
  })
})

// 停住的说明（决策记录 0037，#2874）：一排数取自同一张停住的表，说明交给这一排写一次；不在组里的件自己写。
describe('一组读数的停住说明', () => {
  const stale = { at: Date.UTC(2026, 8, 30, 4, 0), reason: serverProblem(TIMEOUT) }
  const held = (value: number) => ({ stale, value })
  const NOTE = `· ${TIMEOUT}`

  it('结论句不在组里：数照旧写，下面写一次停在什么时候、为什么', () => {
    const html = render(<HeadlineView segments={headlineSegments([{ value: held(1950), format: 'number' }])} />)
    expect(html).toContain('>1950.00<')
    expect(count(html, NOTE)).toBe(1)
  })

  it('在组里：结论句与读数卡数照旧写，自己不写停住的说明（交给组）', () => {
    const sink = createReasonSink()
    const html = render(
      <StaleGroupContext value={sink}>
        <HeadlineView segments={headlineSegments([{ value: held(1950), format: 'number' }])} />
        <ReadoutCard label="涨停数" value={formatValue(held(2), 'number')} />
      </StaleGroupContext>,
    )
    expect(html).toContain('>1950.00<')
    expect(count(html, NOTE)).toBe(0)
  })

  it('市场全景条、情绪温度：件照最后一次的数画，下面写停住的说明', () => {
    const pulse = render(
      <PulseView
        counts={{ rising: 1950, falling: 2650, limitUp: 2, limitDown: 1, flat: 160 }}
        readings={{}}
        stale={stale}
      />,
    )
    expect(count(pulse, NOTE)).toBe(1)
    const sentiment = render(<SentimentView score={57} level={3} stale={stale} />)
    expect(count(sentiment, NOTE)).toBe(1)
    expect(count(render(<SentimentView score={57} level={3} />), NOTE)).toBe(0)
  })
})
