// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactComponentImplementation } from '@a2ui/react/v0_9'
import { simDatasetSpecs } from '@katanaview/market/sim'
import type { DatasetSpec, DatasetTable } from '@katanaview/market/wire/dataset'
import { MessageProcessor } from '@a2ui/web_core/processing'
import { DataContext } from '@a2ui/web_core/v0_9'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { renderProblem } from '../i18n/problem'
import { activateLocale, i18n } from '../i18n/i18n'
import { citedFrom, datasetSource, footnoteSource, type CitedSource } from './cite-source'
import { sourceTableDefinition, wireCites } from './cite-wiring'
import { checkDefinition, type AnalysisComponent, type AnalysisDefinition } from './definition'
import type { AnalysisEnv } from './functions'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
const shown = (problem: Parameters<typeof renderProblem>[0]) => renderProblem(problem, i18n)

// 来源角标（#1069）：同源、接线、校验。角标的来源必须是产出这个数的同一次 query 的，不许另取一次。

const spec: DatasetSpec = { ...simDatasetSpecs()[0], refresh: { kind: 'interval', seconds: 5 } }

/** 每取一次，asOf 往前走一步，表里的 last 等于这一次的 asOf：数和时点对不上就说明角标不是同一次的。 */
function ticking() {
  const calls: Record<string, unknown>[] = []
  let n = 0
  const env: AnalysisEnv = {
    source: () => null,
    link: () => {},
    dataset: (id) =>
      id === spec.id
        ? {
            source: 'service:t',
            clock: 'live',
            spec,
            query: async (_dataset, params) => {
              calls.push(params)
              n += 1
              return {
                dataset: spec.id,
                asOf: 1_000 + n,
                availableAt: 2_000 + n,
                source: { provider: 't', fallback: false },
                rows: [{ symbol: 'A', name: 'a', last: 1_000 + n, changePercent: 1 }],
              } satisfies DatasetTable
            },
          }
        : null,
  }
  return { env, calls }
}

const query = { '@call': 'query', args: { dataset: spec.id, params: { count: 1 } } }
const lastOf = (table: unknown) => ({ '@call': 'field', args: { table, column: 'last' } })
const definition: AnalysisDefinition = {
  title: '角标',
  components: [
    { id: 'root', component: 'Column', children: ['r', 'h'] },
    { id: 'r', component: 'Readout', label: '最新', value: lastOf(query), cite: true },
    { id: 'h', component: 'Headline', parts: ['最新 ', { value: lastOf(query), format: 'number' }], cite: true },
  ],
}

function open(env: AnalysisEnv, input: AnalysisDefinition = definition) {
  const wired = wireCites(input.components)
  const processor = new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
    version: '1.0',
  })
  processor.processMessages([
    {
      version: '1.0',
      createSurface: {
        surfaceId: 's',
        catalogId: CATALOG_ID,
        components: wired.components,
        dataModel: { cite: Object.fromEntries(wired.keys.map((key) => [key, null])) },
      },
    },
  ])
  const surface = processor.model.surfacesMap.get('s')!
  const context = new DataContext(surface, '/')
  const component = (id: string) => wired.components.find((item) => item.id === id)!
  const watch = (value: unknown) => context.subscribeDynamicValue<unknown>(value, () => {})
  return { component, watch }
}

beforeAll(() => activateLocale('zh-CN'))
afterEach(() => {
  vi.useRealTimers()
})

// transform 第一次调用时才动态引入 vega（functions.ts 的 import('./vega/run-transform')）：单独跑约 0.2 秒，
// 全量单测时冷加载与别的 worker 抢 CPU，2026-11-13 在 16 核机器上实测超过默认的 5 秒（#1829）。只放宽超时，不改断言。
describe('角标和显示的数同源', { timeout: 90_000 }, () => {
  it('定时刷新后，角标的 asOf、字段、参数始终是显示的那个数所在的那一次取数', async () => {
    vi.useFakeTimers()
    const { env, calls } = ticking()
    const { component, watch } = open(env)
    const value = watch(component('r').value)
    const cite = watch(component('r').cite)
    await vi.advanceTimersByTimeAsync(0)
    for (let round = 1; round <= 3; round++) {
      // 数等于这一次的 asOf；角标的 asOf 必须是同一个，不是下一次或上一次的。
      const displayed = value.value as number
      const sources = citedFrom(cite.value)
      expect(calls).toHaveLength(round)
      expect(displayed).toBe(1_000 + round)
      expect(sources).toHaveLength(1)
      expect(sources[0].asOf).toBe(displayed)
      expect(sources[0].availableAt).toBe(displayed + 1_000)
      expect(sources[0].id).toBe(spec.id)
      expect(sources[0].params).toEqual({ count: 1 })
      expect(sources[0].fields).toEqual(spec.fields.map((field) => field.label))
      await vi.advanceTimersByTimeAsync(5_000)
    }
    // 取了几次表就是几次：角标没有另外取数。
    expect(calls).toHaveLength(4)
    value.unsubscribe()
    cite.unsubscribe()
  })

  it('经 transform 取数也同源：输出继承输入的来源', async () => {
    const { env } = ticking()
    const through = {
      '@call': 'transform',
      args: { input: query, steps: [{ calculate: 'datum.last + 1', as: 'next' }] },
    }
    const { component, watch } = open(env, {
      title: '变换',
      components: [
        {
          id: 'root',
          component: 'Readout',
          label: '下一',
          value: { ...lastOf(through), args: { ...lastOf(through).args, column: 'next' } },
          cite: true,
        },
      ],
    })
    const value = watch(component('root').value)
    const cite = watch(component('root').cite)
    // transform 按需载入 vega，要真的等一会儿（用不了假时钟）。
    for (let waited = 0; value.value === undefined && waited < 8000; waited += 20)
      await new Promise((resolve) => setTimeout(resolve, 20))
    // 等的是真时间，机器慢时可能已经又取过一次数：核对显示的数与来源出自同一次，不写死第几次。
    const shown = value.value as number
    expect(shown).toBeGreaterThanOrEqual(1_002)
    expect(citedFrom(cite.value)[0].asOf).toBe(shown - 1)
    value.unsubscribe()
    cite.unsubscribe()
  })

  it('一个值里有几次 query：角标列全部来源', async () => {
    vi.useFakeTimers()
    const { env } = ticking()
    const other = { '@call': 'query', args: { dataset: spec.id, params: { count: 1, date: '2026-10-26' } } }
    const both: CitedSource[] = []
    const { component, watch } = open(env, {
      title: '两个',
      components: [
        { id: 'root', component: 'Headline', parts: [{ value: lastOf(query) }, { value: lastOf(other) }], cite: true },
      ],
    })
    const watched = [watch(component('root').parts), watch(component('root').cite)]
    await vi.advanceTimersByTimeAsync(50)
    both.push(...citedFrom(watched[1].value))
    expect(both.map((source) => source.params)).toEqual([{ count: 1 }, { count: 1, date: '2026-10-26' }])
    for (const subscription of watched) subscription.unsubscribe()
  })

  it('没有 query 的来源（不是表、取不到）：角标是空的，不凭空写一个', async () => {
    vi.useFakeTimers()
    const { env } = ticking()
    const { component, watch } = open(env, {
      title: '没有',
      components: [
        {
          id: 'root',
          component: 'Readout',
          label: '无',
          value: lastOf({ '@call': 'query', args: { dataset: 'cn.nothing' } }),
          cite: true,
        },
      ],
    })
    const cite = watch(component('root').cite)
    watch(component('root').value)
    await vi.advanceTimersByTimeAsync(50)
    expect(citedFrom(cite.value)).toEqual([])
  })
})

describe('接线与校验', () => {
  it('wireCites：每个 field 调用拿一个键，组件的 cite 换成路径清单；不改原来的定义', () => {
    const before = JSON.stringify(definition)
    const wired = wireCites(definition.components)
    expect(JSON.stringify(definition)).toBe(before)
    expect(wired.keys).toEqual(['c0', 'c1'])
    const readout = wired.components.find((item) => item.id === 'r')!
    expect(readout.cite).toEqual([{ '@path': '/cite/c0' }])
    expect((readout.value as { args: Record<string, unknown> }).args.cite).toBe('c0')
    const headline = wired.components.find((item) => item.id === 'h')!
    expect(headline.cite).toEqual([{ '@path': '/cite/c1' }])
  })

  it('没写 cite 的组件原样不动', () => {
    const plain: AnalysisComponent[] = [{ id: 'root', component: 'Readout', label: 'x', value: lastOf(query) }]
    expect(wireCites(plain)).toEqual({ components: plain, keys: [] })
  })

  it('checkDefinition：cite 只许 true；值里没有 query + field 的不许写；field 不许自己带 cite', () => {
    expect(checkDefinition(definition).ok).toBe(true)
    const problems = (patch: Record<string, unknown>) => {
      const result = checkDefinition({
        title: 't',
        components: [{ id: 'root', component: 'Readout', label: 'x', value: lastOf(query), ...patch }],
      })
      return result.ok ? [] : result.problems.map(shown)
    }
    expect(problems({ cite: [{ '@path': '/cite/c0' }] })[0]).toContain('只写 true')
    expect(
      problems({ cite: true, value: { '@call': 'last', args: { values: { '@call': 'closes', args: {} } } } })[0],
    ).toContain('才有来源可写')
    expect(
      problems({ cite: true, value: { '@call': 'field', args: { table: query, column: 'last', cite: 'c9' } } })[0],
    ).toContain('由平台填')
  })

  it('打开原表的定义：只含一个 Table，query 同一个数据集与参数，自己过校验', () => {
    const open = sourceTableDefinition('涨跌排行', spec.id, { count: 1 })
    expect(open.components).toEqual([
      { id: 'root', component: 'Table', rows: { '@call': 'query', args: { dataset: spec.id, params: { count: 1 } } } },
    ])
    expect(checkDefinition(open).ok).toBe(true)
    expect(sourceTableDefinition('x', spec.id, {}).components[0].rows).toEqual({
      '@call': 'query',
      args: { dataset: spec.id },
    })
  })
})

describe('来源的写法', () => {
  const official: DatasetSpec = { ...spec, origin: { provider: '交易所', official: true, note: '' } }
  const asOf = { asOf: 1, availableAt: 2 }

  it('主源照数据集声明的官方与否；备用来源一律不当官方，写明口径差', () => {
    const main = datasetSource(official, { ...asOf, source: { provider: '交易所', fallback: false } }, { date: 'x' })
    expect(main).toMatchObject({ official: true, provider: '交易所', asOf: 1, availableAt: 2, params: { date: 'x' } })
    expect(main.note).toBeUndefined()
    const backup = datasetSource(
      official,
      { ...asOf, source: { provider: '东方财富', fallback: true, difference: '成交额含盘后' } },
      {},
    )
    expect(backup).toMatchObject({ official: false, provider: '东方财富' })
    expect(backup.note).toBe('备用来源，口径差：成交额含盘后')
  })

  it('脚注引的数据集：没有时点与参数，弹层里写明', () => {
    const noted = footnoteSource(official)
    expect(noted).toMatchObject({ kind: 'dataset', id: spec.id, official: true, params: {} })
    expect(noted.asOf).toBeUndefined()
    expect(noted.note).toContain('不带时点与参数')
  })
})
