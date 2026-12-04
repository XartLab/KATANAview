// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactComponentImplementation } from '@a2ui/react/v0_9'
import { MessageProcessor } from '@a2ui/web_core/processing'
import { DataContext } from '@a2ui/web_core/v0_9'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
import { cnBoardLeaders, cnBoardRotation } from './sector-tools'
import type { Row, Table } from './tables'

// 板块轮动的格子（#2646 评审）：区间最后一天缺数（服务给 count 0、板块列空着的一行）时，缺数行不参与排名，
// 行按前面最近一个有数据的日子排，并写明「最后一天没有数据」；不拿各板块各自最后出现那天的名次冒充最后一天的。

beforeAll(() => activateLocale('zh-CN'))

const env = { source: () => null, link: () => {}, dataset: () => null }
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

async function run(rows: Row[], params: { side: string; rows: string }) {
  const definition = cnBoardRotation()
  const plot = definition.components.find((item) => item.id === 'plot') as unknown as {
    data: { cells: { args: Record<string, unknown> } }
  }
  const basis = definition.components.find((item) => item.id === 'basis') as unknown as {
    text: { args: { table: { args: Record<string, unknown> } } }
  }
  // 把 query 换成写死的行，别的步骤原样跑。
  const cells = { ...plot.data.cells, args: { ...plot.data.cells.args, input: rows } }
  const text = {
    ...basis.text,
    args: {
      ...basis.text.args,
      table: { ...basis.text.args.table, args: { ...basis.text.args.table.args, input: rows } },
    },
  }
  const processor = new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
    version: '1.0',
  })
  processor.processMessages([
    {
      version: '1.0',
      createSurface: {
        surfaceId: 's',
        catalogId: CATALOG_ID,
        components: [{ id: 'root', component: 'Text', text: 'x' }],
        dataModel: { params: { type: 'concept', days: '7', ...params } },
      },
    },
  ])
  const context = new DataContext(processor.model.surfacesMap.get('s')!, '/')
  const resolve = async <T>(value: unknown): Promise<T> => {
    const subscription = context.subscribeDynamicValue<T>(value, () => {})
    for (let waited = 0; subscription.value === undefined && waited < 10_000; waited += 20) await settle()
    const out = subscription.value as T
    subscription.unsubscribe()
    return out
  }
  return { cells: (await resolve<Table>(cells)).rows, basis: await resolve<string>(text) }
}

const day = (date: string, names: string[]): Row[] =>
  names.map((name, index) => ({
    date,
    rank: index + 1,
    count: names.length,
    code: name,
    name,
    changePercent: (names.length - index) / 100,
    netInflow: null,
    missing: null,
  }))
const missing = (date: string): Row => ({
  date,
  rank: null,
  count: 0,
  code: null,
  name: null,
  changePercent: null,
  netInflow: null,
  missing: '本机没有这一天的存档',
})
/** 20 个板块：12-02 甲领涨、壬领跌；12-03 顺序倒过来；12-04 缺数。 */
const NAMES = Array.from({ length: 20 }, (_, index) => `板${String(index).padStart(2, '0')}`)
const ROWS = [...day('2026-12-02', NAMES), ...day('2026-12-03', [...NAMES].reverse()), missing('2026-12-04')]
const shownNames = (cells: readonly Row[]) => [
  ...new Set(cells.filter((row) => row.name !== null).map((row) => String(row.name))),
]

describe('板块轮动：最后一天缺数（#2646 评审）', { timeout: 30_000 }, () => {
  it('领跌那头：按前面最近一个有数据的日子从倒数第一往上数，行数限制照样生效', async () => {
    const { cells, basis } = await run(ROWS, { side: 'bottom', rows: '15' })
    const names = shownNames(cells)
    expect(names).toHaveLength(15)
    // 12-03 是倒过来的顺序：领跌（排名最后）的是板00…板14。
    expect(new Set(names)).toEqual(new Set(NAMES.slice(0, 15)))
    expect(basis).toBe('最后一天没有数据（12-04），行按 12-03 的排名排')
    // 缺数那天的一行留着（画「无存档」），不参与排名。
    expect(cells.some((row) => row.name === null && row.date === '2026-12-04')).toBe(true)
  })

  it('领涨那头取 12-03 的前 15；最后一天有数据时写「行按最后一天的排名排」', async () => {
    const top = await run(ROWS, { side: 'top', rows: '15' })
    expect(new Set(shownNames(top.cells))).toEqual(new Set(NAMES.slice(5)))
    const full = await run([...day('2026-12-02', NAMES), ...day('2026-12-03', [...NAMES].reverse())], {
      side: 'top',
      rows: '15',
    })
    expect(new Set(shownNames(full.cells))).toEqual(new Set(NAMES.slice(5)))
    expect(full.basis).toBe('行按最后一天的排名排')
  })
})

describe('板块龙头的读数（#2646 浏览器走查）', () => {
  it('主龙头、辅龙的龙头分不上色：它不分涨跌，强调色跟跌的红分不开', () => {
    const components = cnBoardLeaders().components as unknown as { id: string; parts?: unknown }[]
    for (const id of ['lead1Value', 'lead2Value', 'lead3Value']) {
      const parts = components.find((item) => item.id === id)!.parts as Record<string, unknown>[]
      expect(
        parts.some((part) => typeof part === 'object' && 'tone' in part),
        id,
      ).toBe(false)
    }
  })
})
