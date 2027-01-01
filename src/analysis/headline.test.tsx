// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactComponentImplementation } from '@a2ui/react/v0_9'
import { MessageProcessor } from '@a2ui/web_core/processing'
import { DataContext } from '@a2ui/web_core/v0_9'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { msg } from '@lingui/core/macro'
import { activateLocale, i18n } from '../i18n/i18n'
import { renderProblem } from '../i18n/problem'
import { setDisplayZone } from '../time/current'
import { unavailable } from './format'
import { headlineSegments, sentenceReasons } from './headline'
import { checkDefinition } from './definition'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
import { HeadlineView } from './views/HeadlineView'
import { SegmentsView } from './views/SegmentsView'
const shown = (problem: Parameters<typeof renderProblem>[0]) => renderProblem(problem, i18n)

const env = { source: () => null, link: () => {}, dataset: () => null }

describe('结论句：把算出来的数填进句式', () => {
  it('文字原样，数按格式写；tone auto 按正负着色', () => {
    const segments = headlineSegments([
      '最新一根 ',
      { value: 0.0123, format: 'percent', tone: 'auto' },
      '，上一根 ',
      { value: -0.0045, format: 'percent', tone: 'auto' },
      '，波动 ',
      { value: 0.02, format: 'percent', signed: false },
    ])
    expect(segments.map((segment) => segment.text)).toEqual([
      '最新一根 ',
      '+1.23%',
      '，上一根 ',
      '−0.45%',
      '，波动 ',
      '2.00%',
    ])
    expect(segments.map((segment) => segment.tone)).toEqual([undefined, 'up', undefined, 'down', undefined, undefined])
  })

  it('tone 可以指定；零不着色；text 格式写文字；价格与数按位数写', () => {
    const segments = headlineSegments([
      { value: 'SIM1USDT.P', format: 'text', tone: 'accent' },
      { value: 0, format: 'percent', tone: 'auto' },
      { value: 1234.5, format: 'price', digits: 1, tone: 'down' },
      { value: 7, format: 'number', digits: 0 },
    ])
    expect(segments).toEqual([
      { text: 'SIM1USDT.P', value: true, tone: 'accent' },
      { text: '0.00%', value: true, tone: undefined },
      { text: '1,234.5', value: true, tone: 'down' },
      { text: '7', value: true, tone: undefined },
    ])
  })

  it('缺值的「—」不上色：指定的语气色（accent、up、down）只给有值的数（第 98 轮：「情绪」没值时「—」是橙色）', () => {
    const segments = headlineSegments([
      { value: null, format: 'number', tone: 'accent' },
      { value: undefined, format: 'number', tone: 'up' },
      { value: Number.NaN, format: 'percent', tone: 'down' },
      { value: null, format: 'text', tone: 'accent' },
      { value: '', format: 'text', tone: 'accent' },
      { value: 57, format: 'number', digits: 0, tone: 'accent' },
    ])
    expect(segments.map((segment) => [segment.text, segment.tone])).toEqual([
      ['—', undefined],
      ['—', undefined],
      ['—', undefined],
      ['—', undefined],
      ['—', undefined],
      ['57', 'accent'],
    ])
  })

  it('值没到写「—」；取不到也写「—」、不上色，原因带在片段上，整句只写一次（#2863）', () => {
    const segments = headlineSegments([
      { value: undefined, format: 'percent', tone: 'auto' },
      { value: undefined, format: 'text' },
      { value: unavailable('没有连接提供 A.SIM 的行情'), format: 'percent', tone: 'auto' },
      { value: unavailable('没有连接提供 A.SIM 的行情'), format: 'price' },
    ])
    expect(segments).toEqual([
      { text: '—', value: true, tone: undefined },
      { text: '—', value: true, tone: undefined },
      { text: '—', value: true, unavailable: true, reason: '没有连接提供 A.SIM 的行情' },
      { text: '—', value: true, unavailable: true, reason: '没有连接提供 A.SIM 的行情' },
    ])
    expect(sentenceReasons(segments)).toEqual(['没有连接提供 A.SIM 的行情'])
    const html = renderToStaticMarkup(<HeadlineView segments={segments} />)
    // 数用户看得到的字（原因那一行的 title 是全文，给悬停看，不算）。
    expect(html.replace(/<[^>]*>/g, '').match(/没有连接提供 A.SIM 的行情/g)).toHaveLength(1)
    expect(html).toContain('kc-an-headline-reason')
    // 稿件句子（SegmentsView）同样：句末写一次，行内。
    const sentence = renderToStaticMarkup(
      <p>
        <SegmentsView segments={segments} />
      </p>,
    )
    expect(sentence.match(/没有连接提供 A.SIM 的行情/g)).toHaveLength(1)
    expect(sentence).toContain('kc-an-headline-reason is-inline')
  })

  it('全缺数时带单位或句式的结论句收成一个「—」，不留「— 板」「— 只票」半句话（RC-10）', () => {
    const emptyLeader = headlineSegments([
      { value: unavailable('没有数据'), format: 'text' },
      ' ',
      { value: unavailable('没有数据'), format: 'number', digits: 0, signed: false },
      ' 板',
    ])
    const leaderText = renderToStaticMarkup(<HeadlineView segments={emptyLeader} />).replace(/<[^>]*>/g, '')
    expect(leaderText).toContain('—')
    expect(leaderText).toContain('没有数据')
    expect(leaderText).not.toMatch(/—\s*板/)

    const emptySeat = headlineSegments([
      { value: unavailable('没有数据'), format: 'text' },
      ' · 净额 ',
      { value: unavailable('没有数据'), format: 'cnAmount', tone: 'auto' },
      ' · 碰了 ',
      { value: unavailable('没有数据'), format: 'number', digits: 0 },
      ' 只票',
    ])
    const seatText = renderToStaticMarkup(<HeadlineView segments={emptySeat} />).replace(/<[^>]*>/g, '')
    expect(seatText).toContain('没有数据')
    expect(seatText).not.toMatch(/—\s*只/)

    // 有数时照常带单位；纯分隔符「— / —」不收起。
    const filled = renderToStaticMarkup(
      <HeadlineView
        segments={headlineSegments([
          { value: '甲股', format: 'text' },
          ' ',
          { value: 3, format: 'number', digits: 0, signed: false },
          ' 板',
        ])}
      />,
    ).replace(/<[^>]*>/g, '')
    expect(filled).toBe('甲股 3 板')

    const sepOnly = renderToStaticMarkup(
      <HeadlineView
        segments={headlineSegments([
          { value: unavailable('没有数据'), format: 'number' },
          ' / ',
          { value: unavailable('没有数据'), format: 'number' },
        ])}
      />,
    ).replace(/<[^>]*>/g, '')
    expect(sepOnly).toContain('— / —')
  })

  it('画在屏上时，还没到的数先按到手后的宽度占好；取不到的仍是一个「—」', () => {
    const [pending, text, missing] = headlineSegments(
      [
        { value: undefined, format: 'number', digits: 4 },
        { value: undefined, format: 'text' },
        { value: unavailable('没有数据'), format: 'number' },
      ],
      { reserve: true },
    )
    // 「100.0000」八格、名字四格：「—」加垫的空格。
    expect(pending.text).toBe('—' + '\u2007'.repeat(7))
    expect(text.text).toBe('—' + '\u2007'.repeat(3))
    expect(missing.text).toBe('—')
  })

  it('渲染：数用读数的样式，涨跌用语义色的类', () => {
    const html = renderToStaticMarkup(
      <HeadlineView
        segments={headlineSegments([
          '可开 ',
          { value: 20, format: 'number' },
          '，浮盈 ',
          { value: 0.02, format: 'percent', tone: 'auto' },
        ])}
      />,
    )
    expect(html).toContain('<p class="kc-an-headline">可开 <span class="kc-an-headline-value">20.00</span>')
    expect(html).toContain('kc-an-headline-value is-up">+2.00%')
    expect(
      renderToStaticMarkup(
        <HeadlineView segments={headlineSegments([{ value: -0.02, format: 'percent', tone: 'auto' }])} />,
      ),
    ).toContain('is-down">−2.00%')
  })
})

// 显示时区是全局的，shared project 里各文件共用一个环境：用完要还原（#1388）。
afterEach(() => setDisplayZone('local'))

describe('结论句里停住的值', () => {
  const stale = { at: Date.UTC(2026, 9, 8, 14, 32), reason: '上游格式变了' }
  it('值照旧格式化、auto 照里面的数定颜色，片段带着 stale；句子下面写停在什么时候', () => {
    setDisplayZone('utc')
    const segments = headlineSegments(['涨 ', { value: { stale, value: 0.02 }, format: 'percent', tone: 'auto' }])
    expect(segments[1]).toMatchObject({ text: '+2.00%', tone: 'up', stale })
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <HeadlineView segments={segments} />
      </I18nProvider>,
    )
    expect(html).toContain('is-up">+2.00%')
    expect(html).toContain('停在 14:32 · 上游格式变了')
  })
  it('没停住的没有说明', () => {
    expect(headlineSegments([{ value: 1 }])[0].stale).toBeUndefined()
  })
})

describe('结论句经 A2UI 求值', () => {
  it('parts 里的函数调用被解析成值，跟着数据模型变', () => {
    const processor = new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
      version: '1.0',
    })
    const components = [{ id: 'root', component: 'Headline', parts: ['x'] }]
    processor.processMessages([
      { version: '1.0', createSurface: { surfaceId: 's', catalogId: CATALOG_ID, components, dataModel: { n: 3 } } },
    ])
    const context = new DataContext(processor.model.surfacesMap.get('s')!, '/')
    const parts = ['共 ', { value: { '@path': '/n' }, format: 'number', digits: 0 }, ' 个']
    const subscription = context.subscribeDynamicValue<unknown[]>(parts, () => {})
    expect(headlineSegments(subscription.value).map((segment) => segment.text)).toEqual(['共 ', '3', ' 个'])
    subscription.unsubscribe()
  })
})

describe('结论句的校验', () => {
  const headline = (parts: unknown) => {
    const result = checkDefinition({ title: 't', components: [{ id: 'root', component: 'Headline', parts }] })
    return result.ok ? result : { ok: false as const, problems: result.problems.map(shown) }
  }
  const call = { '@call': 'quote', args: { symbol: 'A.SIM', field: 'last' } }

  it('文字加平台函数给的值放行', () => {
    expect(headline(['最新 ', { value: call, format: 'price' }]).ok).toBe(true)
  })

  it('写死的数、绑到数据模型、写错的格式与键都被挡，带路径', () => {
    const check = headline([
      { value: 5, format: 'percent' },
      { value: { '@path': '/x' } },
      { value: call, format: 'big', color: 'red' },
    ])
    expect(check.ok).toBe(false)
    if (!check.ok) {
      expect(check.problems).toEqual([
        '/components/0/parts/0/value：要来自平台函数（{ "@call": … }），不能写死或绑到数据模型',
        '/components/0/parts/1/value：要来自平台函数（{ "@call": … }），不能写死或绑到数据模型',
        '/components/0/parts/2/format：可用 percent、price、number、compact、cnAmount、text',
        '/components/0/parts/2/color：没有这个键，可用 value、format、tone、digits、signed',
      ])
    }
    expect(headline([]).ok).toBe(false)
  })
  it('整句句式（sentence）：数从槽位来、按槽位上色，句子是一条译文，英文可以换序', async () => {
    const sentence = msg({ message: '最近收盘一根 {ret}，高于近 {n} 根里的 {pctile}%', context: 'headline' })
    const parts = [
      {
        sentence,
        slots: {
          ret: { value: 0.012, format: 'percent', tone: 'auto' },
          n: { value: 200, format: 'number', digits: 0 },
          pctile: { value: 72, format: 'number', digits: 0 },
        },
      },
    ]
    const zh = headlineSegments(parts)
    expect(zh.map((segment) => segment.text).join('')).toMatch(/^最近收盘一根 \+?1\.20%，高于近 200 根里的 72%$/)
    expect(zh.filter((segment) => segment.value).map((segment) => segment.tone)).toEqual(['up', undefined, undefined])
    try {
      await activateLocale('en')
      const en = headlineSegments(parts)
      expect(en.map((segment) => segment.text).join('')).toMatch(
        /^Latest bar \+?1\.20%, higher than 72% of the last 200 bars$/,
      )
    } finally {
      await activateLocale('zh-CN')
    }
  })
})
