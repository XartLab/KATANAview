// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactComponentImplementation } from '@a2ui/react/v0_9'
import { MessageProcessor } from '@a2ui/web_core/processing'
import { DataContext } from '@a2ui/web_core/v0_9'
import { describeDataset, MACRO_CALENDAR, type DatasetTable } from '@katanaview/market/wire'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nProvider } from '@lingui/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { setDisplayZone } from '../time/current'
import { boundDatasets, checkDefinition } from './definition'
import { CALENDAR_DEFAULTS, economicCalendarTool } from './economic-calendar'
import type { AnalysisEnv } from './functions'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
import { tableData } from './table-rows'
import { activeTool, BUILT_IN_TOOLS } from './tools'
import { TableView } from './views/TableView'

/** 组件里用了 useLingui，渲染要经 I18nProvider（和线上一样）。 */
const renderWithI18n = (node: ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

// 内置工具「经济日历」（#634）：定义合规、只要数据集 macro.calendar（不要行情、不要品种）、四个下拉的值原样进数据集的参数、
// 改了就重新取；表按显示时区分日，公布值比预期高写涨色、低写跌色，单位接在数后面，没有事件写明。数据集用测试里的一张表，不连服务。

const utc = (text: string) => Date.parse(`${text}Z`)
const SPEC = describeDataset(MACRO_CALENDAR, {
  refresh: { kind: 'interval', seconds: 60 },
  origin: { provider: 'test', official: false, note: '' },
})

const row = (
  time: string,
  country: string,
  event: string,
  importance: string,
  values: Record<string, unknown> = {},
) => ({
  time: utc(time),
  country,
  countryName: country,
  event,
  importance,
  previous: null,
  forecast: null,
  actual: null,
  unit: null,
  availableAt: utc(time),
  ...values,
})
const ROWS = [
  row('2026-10-23T12:30:00', 'US', 'Initial Jobless Claims', 'medium', {
    previous: 200,
    forecast: 200,
    actual: 194,
    unit: 'K',
  }),
  row('2026-10-23T13:00:00', 'US', 'CPI', 'high', { previous: 2.8, forecast: 2.9, actual: 3.1, unit: '%' }),
  row('2026-10-23T13:30:00', 'DE', 'Ifo', 'medium', { previous: 90, forecast: 90, actual: 90 }),
  row('2026-10-24T01:30:00', 'JP', 'National CPI', 'high', { previous: 2.1, forecast: 2.2, actual: null, unit: '%' }),
]

const NOW = utc('2026-10-23T14:00:00')
const DAY = 86_400_000

/** 调用记录 + 数据集：照服务的语义按 UTC 日取（起点是今天往前 back 天的 UTC 零点，取 days 天）并按重要度筛（至少到这一档）。 */
function provider(source: readonly (typeof ROWS)[number][] = ROWS, now: number = NOW) {
  const calls: Record<string, unknown>[] = []
  let done = 0
  const rank = ['low', 'medium', 'high']
  const env: AnalysisEnv = {
    source: () => null,
    link: () => {},
    dataset: (id) =>
      id === 'macro.calendar'
        ? {
            source: 'service:nasdaq',
            spec: SPEC,
            query: async (_dataset, params) => {
              calls.push(params)
              const start = Math.floor(now / DAY) * DAY - Number(params.back ?? 0) * DAY
              const end = start + Number(params.days ?? 7) * DAY
              const minimum = rank.indexOf(typeof params.importance === 'string' ? params.importance : 'low')
              const table: DatasetTable = {
                dataset: 'macro.calendar',
                asOf: utc('2026-10-23T14:00:00'),
                availableAt: utc('2026-10-23T14:00:00'),
                source: { provider: 'test', fallback: false },
                rows: source.filter(
                  (item) => item.time >= start && item.time < end && rank.indexOf(item.importance) >= minimum,
                ),
              }
              done += 1
              return table
            },
          }
        : null,
  }
  /** 已发出还没返回的取数条数：为 0 才算取完。 */
  const pending = () => calls.length - done
  return { env, calls, pending }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

function open(env: AnalysisEnv) {
  const tool = economicCalendarTool
  const definition = tool.definition
  const processor = new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
    version: 'v1.0',
  })
  processor.processMessages([
    {
      version: 'v1.0',
      createSurface: {
        surfaceId: 'calendar',
        catalogId: CATALOG_ID,
        components: definition.components,
        dataModel: structuredClone(definition.dataModel ?? {}),
      },
    },
  ])
  const surface = processor.model.surfacesMap.get('calendar')!
  const table = definition.components.find((item) => item.id === 'table')!
  return { surface, context: new DataContext(surface, '/'), table }
}

async function rowsNow(context: DataContext, rows: unknown, until: (count: number) => boolean) {
  const subscription = context.subscribeDynamicValue<unknown>(rows, () => {})
  let count = tableData(subscription.value).rows.length
  for (let waited = 0; waited < 4000 && !until(count); waited += 20) {
    await settle()
    count = tableData(subscription.value).rows.length
  }
  const out = tableData(subscription.value)
  subscription.unsubscribe()
  return out
}

// 「现在」固定在 2026-10-23 14:00 UTC，显示时区在每条里明说，不依赖本机 TZ。
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  setDisplayZone('utc')
})
afterEach(() => {
  vi.useRealTimers()
  setDisplayZone('local')
})

describe('内置工具：经济日历', () => {
  it('在内置工具里，定义合规，只要数据集 macro.calendar：不要行情，不要品种或自选', () => {
    expect(BUILT_IN_TOOLS.map((tool) => tool.id)).toContain('economic-calendar')
    expect(checkDefinition(economicCalendarTool.definition)).toMatchObject({ ok: true })
    expect([...boundDatasets(economicCalendarTool.definition)]).toEqual(['macro.calendar'])
    const active = activeTool('economic-calendar', '')
    expect(active).toMatchObject({ custom: false, feed: false, name: '经济日历' })
    expect(active.keys.has('symbol')).toBe(false)
    expect(active.keys.has('watchlist')).toBe(false)
  })

  it('四个下拉的默认值都是各自选项里的一项，值原样进数据集的参数', async () => {
    const { env, calls } = provider()
    const { context, table } = open(env)
    const result = await rowsNow(context, (table as unknown as { rows: unknown }).rows, (count) => count > 0)
    // 显示时区是 UTC：窗口正好是 UTC 日，数字参数（#1202）。
    expect(calls[0]).toEqual({ ...CALENDAR_DEFAULTS, back: 0, days: 7 })
    // 默认「中及以上」：不含低档，这里的表里没有低档所以四行都在。
    expect(result.rows).toHaveLength(4)
    expect(result.fields?.map((field) => field.name)).toContain('forecast')
  })

  it('改重要度：参数变了先重取，行数跟着变', async () => {
    const { env, calls, pending } = provider()
    const { surface, context, table } = open(env)
    const rows = (table as unknown as { rows: unknown }).rows
    expect((await rowsNow(context, rows, (count) => count > 0)).rows).toHaveLength(4)
    surface.dataModel.set('/params/importance', 'high')
    const high = await rowsNow(context, rows, (count) => count === 2)
    expect(high.rows.map((item) => item.event)).toEqual(['CPI', 'National CPI'])
    expect(calls.at(-1)).toMatchObject({ importance: 'high' })
    surface.dataModel.set('/params/country', 'JP')
    surface.dataModel.set('/params/days', '14')
    await rowsNow(context, rows, () => calls.at(-1)?.days === 14 && pending() === 0)
    expect(calls.at(-1)).toMatchObject({ country: 'JP', days: 14, importance: 'high' })
  })

  it('没有连接提供这个数据集：值里带原因，表头照样在', async () => {
    const { context, table } = open({ source: () => null, link: () => {}, dataset: () => null })
    const subscription = context.subscribeDynamicValue<unknown>((table as unknown as { rows: unknown }).rows, () => {})
    await settle()
    const data = tableData(subscription.value)
    subscription.unsubscribe()
    expect(data.rows).toEqual([])
    expect(JSON.stringify(data.reason)).toContain('macro.calendar')
  })
})

describe('经济日历的取数窗口（#1202）：服务按 UTC 日取，表按显示时区分日', () => {
  const at = (time: string, event: string) => row(time, 'US', event, 'high')
  const one = async (zone: string, rows: typeof ROWS) => {
    setDisplayZone(zone)
    const { env, calls, pending } = provider(rows)
    const { surface, context, table } = open(env)
    surface.dataModel.set('/params/days', '1')
    // 等到取数窗口按新的天数（默认是 7，这里无论哪个时区都不会再是 7）发出并返回，不干等到上限。
    const fetched = () => calls.length > 0 && pending() === 0 && calls.at(-1)!.days !== 7
    const result = await rowsNow(context, (table as unknown as { rows: unknown }).rows, fetched)
    return { events: result.rows.map((item) => item.event), calls }
  }

  it('Asia/Shanghai：首日本地 01:00 的事件（前一个 UTC 日）出现，范围外的不出现', async () => {
    const { events, calls } = await one('Asia/Shanghai', [
      at('2026-10-22T15:00:00', '前一天本地 23:00'),
      at('2026-10-22T17:00:00', '首日本地 01:00'),
      at('2026-10-23T08:00:00', '首日本地 16:00'),
      at('2026-10-23T17:00:00', '次日本地 01:00'),
    ])
    expect(events).toEqual(['首日本地 01:00', '首日本地 16:00'])
    expect(calls.at(-1)).toMatchObject({ back: 1, days: 2 })
  })

  it('America/New_York：末日本地晚上的事件（后一个 UTC 日）出现，范围外的不出现', async () => {
    const { events } = await one('America/New_York', [
      at('2026-10-23T03:00:00', '前一天本地 23:00'),
      at('2026-10-23T12:30:00', '首日本地 08:30'),
      at('2026-10-24T02:00:00', '末日本地 22:00'),
      at('2026-10-24T04:30:00', '次日本地 00:30'),
    ])
    expect(events).toEqual(['首日本地 08:30', '末日本地 22:00'])
  })

  it('Asia/Shanghai 本地 07:00、UTC 还是前一天：选「今天」出本地今天的事件，不是本地昨天的', async () => {
    const now = utc('2026-10-22T23:00:00')
    vi.setSystemTime(now)
    setDisplayZone('Asia/Shanghai')
    const { env, calls, pending } = provider(
      [
        at('2026-10-22T15:00:00', '本地昨天 23:00'),
        at('2026-10-22T16:30:00', '本地今天 00:30'),
        at('2026-10-23T10:00:00', '本地今天 18:00'),
        at('2026-10-23T16:30:00', '本地明天 00:30'),
      ],
      now,
    )
    const { surface, context, table } = open(env)
    surface.dataModel.set('/params/days', '1')
    const fetched = () => calls.length > 0 && pending() === 0 && calls.at(-1)!.days !== 7
    const result = await rowsNow(context, (table as unknown as { rows: unknown }).rows, fetched)
    expect(result.rows.map((item) => item.event)).toEqual(['本地今天 00:30', '本地今天 18:00'])
  })

  it('显示时区是 UTC 时范围就是原来的 UTC 日；换时区按新的重取', async () => {
    const rows = [at('2026-10-22T17:00:00', '上海首日 01:00'), at('2026-10-23T09:00:00', 'UTC 首日 09:00')]
    expect((await one('utc', rows)).events).toEqual(['UTC 首日 09:00'])
    const { env } = provider(rows)
    const { context, table } = open(env)
    const target = (table as unknown as { rows: unknown }).rows
    expect((await rowsNow(context, target, (count) => count > 0)).rows).toHaveLength(1)
    const subscription = context.subscribeDynamicValue<unknown>(target, () => {})
    // 订阅一建就先等它按 UTC 取完，再换时区：否则取数排在微任务里，会直接读到新时区，测不到「换了重取」。
    await settle()
    expect(tableData(subscription.value).rows).toHaveLength(1)
    setDisplayZone('Asia/Shanghai')
    let count = 0
    for (let waited = 0; waited < 2000 && count < 2; waited += 20) {
      await settle()
      count = tableData(subscription.value).rows.length
    }
    subscription.unsubscribe()
    expect(count).toBe(2)
  })
})

describe('经济日历的表', () => {
  const columns = (
    economicCalendarTool.definition.components.find((item) => item.id === 'table') as unknown as {
      columns: never[]
    }
  ).columns
  const render = (rows: typeof ROWS, props: { empty?: string } = {}) =>
    renderWithI18n(<TableView columns={columns} rows={rows} groupBy="time" {...props} />)

  it('按日分组：每到新的一天（显示时区）插一行日期', () => {
    setDisplayZone('utc')
    const html = render(ROWS)
    expect(html.match(/<tr class="kc-an-table-group">/g)).toHaveLength(2)
    expect(html).toContain('colSpan="7">2026-10-23</th>')
    expect(html).toContain('colSpan="7">2026-10-24</th>')
    // 换显示时区，日期跟着换：东京时间 2026-10-24 凌晨 00:30 UTC+9 = 09:30，前三行 21:30–22:30 前一天晚上也在 10-23 的 21:30 起，仍是 10-23，只剩 JP 这一行是 10-24。
    setDisplayZone('Asia/Tokyo')
    expect(render(ROWS)).toContain('2026-10-24</th>')
  })

  it('时间只写时分，按显示时区；国家、事件、重要度（高 / 中）原样或按对照写', () => {
    setDisplayZone('utc')
    const html = render(ROWS)
    expect(html).toContain('<td class="is-num">12:30</td>')
    expect(html).toContain('<td>Initial Jobless Claims</td>')
    expect(html).toContain('<td>高</td>')
    expect(html).toContain('<td>中</td>')
    setDisplayZone('Asia/Shanghai')
    expect(render(ROWS)).toContain('<td class="is-num">20:30</td>')
  })

  it('公布值比预期高写涨色、低写跌色，相等或缺一个不上色；单位接在数后面', () => {
    setDisplayZone('utc')
    const html = render(ROWS)
    // 初请失业金：公布 194K 低于预期 200K → 跌色；CPI：3.1% 高于 2.9% → 涨色；Ifo：90 = 90 → 不上色；日本 CPI：还没公布 → —。
    expect(html).toContain('<td class="is-num is-down">194K</td>')
    expect(html).toContain('<td class="is-num is-up">3.1%</td>')
    expect(html).toContain('<td class="is-num">90</td>')
    expect(html).toMatch(/<td class="is-num">2\.2%<\/td><td class="is-num">—<\/td>/)
    // 前值和预期不上色。
    expect(html).toContain('<td class="is-num">200K</td>')
  })

  it('没有事件：写明，不是「—」；取不到时写原因', () => {
    expect(render([], { empty: 'none here' })).toContain('none here')
    expect(
      renderWithI18n(<TableView columns={columns} rows={[]} reason="上游回了 403" groupBy="time" empty="x" />),
    ).toContain('上游回了 403')
  })
})

describe('文案', () => {
  afterEach(async () => {
    await activateLocale('zh-CN')
  })

  it('切到英文：名字、说明、下拉和列头都是英文，值不变', async () => {
    await activateLocale('en')
    expect(economicCalendarTool.name).toBe('Economic calendar')
    const definition = economicCalendarTool.definition
    const labels = definition.components.flatMap((item) => (typeof item.label === 'string' ? [item.label] : []))
    expect(labels).toEqual(expect.arrayContaining(['Days', 'Country/region', 'Importance']))
    const table = definition.components.find((item) => item.id === 'table') as unknown as {
      columns: { label: string }[]
      empty: string
    }
    expect(table.columns.map((column) => column.label)).toEqual([
      'Time',
      'Country/region',
      'Event',
      'Importance',
      'Previous',
      'Forecast',
      'Actual',
    ])
    // 没有中文漏出来。
    expect(JSON.stringify(definition)).not.toMatch(/[一-鿿]/)
    expect(definition.dataModel).toEqual({ params: { ...CALENDAR_DEFAULTS } })
  })
})
