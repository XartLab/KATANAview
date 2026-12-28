// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactComponentImplementation } from '@a2ui/react/v0_9'
import { MessageProcessor } from '@a2ui/web_core/processing'
import { DataContext } from '@a2ui/web_core/v0_9'
import { describe, expect, it } from 'vite-plus/test'
import { env as ashareEnv } from './ashare-test-env'
import { isStaleValue } from './format'
import type { AnalysisEnv } from './functions'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
import { cnHotOverview } from './review-tools'
import type { Table } from './tables'
import { i18n } from '../i18n/i18n'
import { serverProblem, type Problem, renderProblem } from '../i18n/problem'
const shown = (problem: Parameters<typeof renderProblem>[0]) => renderProblem(problem, i18n)

// transform、field 经 A2UI 的处理器跑（跟组件里一样）：字面量的步骤、/params 的路径、别的函数的输出都要接得住。

const env = { source: () => null, link: () => {}, dataset: () => null }

function surfaceWith(dataModel: Record<string, unknown>, analysisEnv: AnalysisEnv = env) {
  const processor = new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(analysisEnv)], undefined, {
    version: '1.0',
  })
  const components = [{ id: 'root', component: 'Text', text: 'x' }]
  processor.processMessages([
    { version: '1.0', createSurface: { surfaceId: 's', catalogId: CATALOG_ID, components, dataModel } },
  ])
  const surface = processor.model.surfacesMap.get('s')!
  return { surface, context: new DataContext(surface, '/'), processor }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
/** 等值到（vega 按需加载，第一次要等一会儿）；等不到就返回 undefined（field 取不到数时就是这样）。 */
const resolve = async <T>(context: DataContext, value: unknown, wait = 5000): Promise<T> => {
  const subscription = context.subscribeDynamicValue<T>(value, () => {})
  for (let waited = 0; subscription.value === undefined && waited < wait; waited += 20) await settle()
  const out = subscription.value as T
  subscription.unsubscribe()
  return out
}

// transform 第一次调用时才动态引入 vega（functions.ts 的 import('./vega/run-transform')）：单独跑约 0.2～0.35 秒，
// 全量单测时冷加载与别的 worker 抢 CPU，2026-11-13 在 16 核机器上实测超过默认的 5 秒（#1829）。只放宽超时，不改断言。
describe('transform 与 field 经 A2UI 求值', { timeout: 90_000 }, () => {
  it('输入是一列数：转成 { i, value } 行，表达式读 /params 里的数', async () => {
    const { context } = surfaceWith({ params: { k: 10 } })
    const table = await resolve<Table>(context, {
      '@call': 'transform',
      args: {
        input: [1, 2, 3],
        steps: [{ calculate: 'datum.value * k', as: 'y' }],
        params: { '@path': '/params' },
      },
    })
    expect(table.rows).toEqual([
      { i: 0, value: 1, y: 10 },
      { i: 1, value: 2, y: 20 },
      { i: 2, value: 3, y: 30 },
    ])
  })

  it('输入表是停住的：变换出的表带着同一份 stale', async () => {
    const { context } = surfaceWith({})
    const stale = { at: 1_000, reason: serverProblem('上游格式变了') }
    const input = { rows: [{ last: 2 }], fields: [], stale }
    const table = await resolve<Table & { stale?: unknown }>(context, {
      '@call': 'transform',
      args: { input, steps: [{ calculate: 'datum.last * 2', as: 'y' }] },
    })
    expect(table.rows).toEqual([{ last: 2, y: 4 }])
    expect(table.stale).toEqual(stale)
    const fresh = await resolve<Table & { stale?: unknown }>(context, {
      '@call': 'transform',
      args: { input: { rows: [{ last: 2 }], fields: [] }, steps: [] },
    })
    expect(fresh.stale).toBeUndefined()
  })

  it('field 也能取文字（结论句里写品种名用）', async () => {
    const { context } = surfaceWith({})
    const table = {
      rows: [
        { symbol: 'A', last: 1 },
        { symbol: 'B', last: 2 },
      ],
      fields: [],
    }
    expect(await resolve<string>(context, { '@call': 'field', args: { table, column: 'symbol', row: -1 } })).toBe('B')
    expect(await resolve<number>(context, { '@call': 'field', args: { table, column: 'last' } })).toBe(1)
  })

  it('输入是 query 那样的表或 stats 那样的行；field 取出一个数', async () => {
    const { context } = surfaceWith({ params: { risk: 0.02 } })
    const rows = [
      { symbol: 'A', last: 100 },
      { symbol: 'B', last: 50 },
    ]
    const call = {
      '@call': 'transform',
      args: {
        input: { rows, fields: [] },
        steps: [{ calculate: 'datum.last * risk', as: 'risked' }],
        params: { '@path': '/params' },
      },
    }
    expect(await resolve<number>(context, { '@call': 'field', args: { table: call, column: 'risked', row: 1 } })).toBe(
      1,
    )
    expect(await resolve<number>(context, { '@call': 'field', args: { table: call, column: 'risked', row: -2 } })).toBe(
      2,
    )
    expect(
      await resolve<number>(context, { '@call': 'field', args: { table: call, column: 'nope' } }, 300),
    ).toBeUndefined()
  })

  it('改了 /params 的值，变换用新的值重跑', async () => {
    const { surface, context } = surfaceWith({ params: { k: 2 } })
    const field = {
      '@call': 'field',
      args: {
        table: {
          '@call': 'transform',
          args: { input: [5], steps: [{ calculate: 'datum.value * k', as: 'y' }], params: { '@path': '/params' } },
        },
        column: 'y',
      },
    }
    const seen: unknown[] = []
    const subscription = context.subscribeDynamicValue<number>(field, (value) => seen.push(value))
    for (let i = 0; i < 250 && !seen.includes(10); i++) await settle()
    surface.dataModel.set('/params/k', 7)
    for (let i = 0; i < 250 && !seen.includes(35); i++) await settle()
    subscription.unsubscribe()
    expect(seen.filter((value) => value !== undefined)).toEqual([10, 35])
  })

  it('步骤不合规、输入取不到：值里带原因，不是空表', async () => {
    const { context } = surfaceWith({})
    const bad = await resolve<{ unavailable: Problem }>(context, {
      '@call': 'transform',
      args: { input: [1], steps: [{ lookup: 'x' }] },
    })
    expect(shown(bad.unavailable)).toContain('/steps/0')
    const upstream = await resolve<{ unavailable: Problem }>(context, {
      '@call': 'transform',
      args: { input: { '@call': 'closes', args: { symbol: 'X.SIM', interval: 'H1', count: 20 } }, steps: [] },
    })
    expect(shown(upstream.unavailable)).toContain('X.SIM')
  })

  it('白名单外的表达式函数在求值前就被拒', async () => {
    const { context } = surfaceWith({})
    const out = await resolve<{ unavailable: Problem }>(context, {
      '@call': 'transform',
      args: { input: [1], steps: [{ calculate: 'data("input")', as: 'y' }] },
    })
    expect(shown(out.unavailable)).toContain('data')
  })

  it('field 从停住的表取值，经 A2UI 交出去仍是 { stale, value }，不被当成 signal 拆成光秃秃的数（#2874）', async () => {
    const stale = { at: 1_000, reason: serverProblem('上游超时') }
    const { context } = surfaceWith({ table: { rows: [{ last: 2 }], fields: [], stale } })
    const value = await resolve<unknown>(context, {
      '@call': 'field',
      args: { table: { '@path': '/table' }, column: 'last' },
    })
    expect(value).toEqual({ stale, value: 2 })
  })

  it('数据集重取失败：直接取的表和 transform 筛出来的行，field 读到的数都带停住的说明（#2874）', async () => {
    // 模拟的 A 股数据集（ashare-test-env.ts），刷新间隔改成 50 毫秒，好在测试里等到重取；failing 打开后每次重取都报上游超时。
    let failing = false
    const flaky: AnalysisEnv = {
      ...ashareEnv,
      dataset: (id) => {
        const provider = ashareEnv.dataset(id)
        return (
          provider && {
            ...provider,
            spec: { ...provider.spec, refresh: { kind: 'interval', seconds: 0.05 } },
            query: (dataset, params, signal) =>
              failing ? Promise.reject(new Error('上游超时')) : provider.query(dataset, params, signal),
          }
        )
      },
    }
    const { context } = surfaceWith({}, flaky)
    const rising = context.subscribeDynamicValue<unknown>(
      { '@call': 'field', args: { table: { '@call': 'query', args: { dataset: 'cn.breadth' } }, column: 'rising' } },
      () => {},
    )
    const index = context.subscribeDynamicValue<unknown>(
      {
        '@call': 'field',
        args: {
          table: {
            '@call': 'transform',
            args: {
              input: { '@call': 'query', args: { dataset: 'cn.indices' } },
              steps: [{ filter: "datum.symbol === '000001.XSHG'" }],
            },
          },
          column: 'last',
        },
      },
      () => {},
    )
    for (let i = 0; i < 250 && (typeof rising.value !== 'number' || typeof index.value !== 'number'); i++)
      await settle()
    expect(rising.value).toBe(1950)
    expect(index.value).toBe(3668.19)
    failing = true
    for (let i = 0; i < 250 && !(isStaleValue(rising.value) && isStaleValue(index.value)); i++) await settle()
    for (const [held, last] of [
      [rising.value, 1950],
      [index.value, 3668.19],
    ] as const) {
      expect(isStaleValue(held)).toBe(true)
      if (!isStaleValue(held)) continue
      expect(held.value).toBe(last)
      expect(shown(held.stale.reason)).toContain('上游超时')
    }
    rising.unsubscribe()
    index.unsubscribe()
  })
})

describe('每分钟成交额（#2430 审查）', { timeout: 30_000 }, () => {
  it('沪深有一市缺累计额的那一分钟是空，不拿一市当两市、不当 0', async () => {
    const volume = cnHotOverview().components.find((item) => item.id === 'volume') as unknown as {
      rows: { args: { steps: unknown[] } }
    }
    const row = (minute: number, symbol: string, cumAmount: number | null) => ({
      symbol,
      time: minute,
      clock: `09:3${minute}`,
      cumAmount,
    })
    const rows = [
      row(0, '000001.XSHG', 10),
      row(0, '399106.XSHE', 20),
      row(1, '000001.XSHG', 15),
      row(1, '399106.XSHE', null),
      row(2, '000001.XSHG', null),
      row(2, '399106.XSHE', null),
      row(3, '000001.XSHG', 30),
      row(3, '399106.XSHE', 40),
      row(4, '000001.XSHG', 35),
      row(4, '399106.XSHE', 45),
    ]
    const { context } = surfaceWith({})
    const table = await resolve<Table>(context, {
      '@call': 'transform',
      args: { input: { rows }, steps: volume.rows.args.steps },
    })
    expect(table.rows.map((item) => item.amount)).toEqual([null, null, null, null, 10])
  })
})
