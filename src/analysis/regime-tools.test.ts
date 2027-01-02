// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactComponentImplementation } from '@a2ui/react/v0_9'
import { MessageProcessor } from '@a2ui/web_core/processing'
import { DataContext } from '@a2ui/web_core/v0_9'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
import { cnMarketRegime, cnRegimeLadder, cnRegimePhases } from './regime-tools'
import type { Row } from './tables'

// 环境总览的「然后呢」（#2644 评审）：次日与 5 日后各按自己有没有数取样本，次日缺存档不连坐有效的五日样本。

beforeAll(() => activateLocale('zh-CN'))

const env = { source: () => null, link: () => {}, dataset: () => null }
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

/** 把定义里所有取 cn.regimeHistory 的 query 换成写死的行，别的步骤原样跑。 */
const withRows = (value: unknown, rows: Row[]): unknown => {
  if (Array.isArray(value)) return value.map((item) => withRows(item, rows))
  if (typeof value !== 'object' || value === null) return value
  const record = value as Record<string, unknown>
  if (record['@call'] === 'query' && (record.args as { dataset?: string }).dataset === 'cn.regimeHistory') return rows
  return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, withRows(item, rows)]))
}

async function resolveWith(value: unknown) {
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
        dataModel: { params: { window: '120' } },
      },
    },
  ])
  const context = new DataContext(processor.model.surfacesMap.get('s')!, '/')
  const subscription = context.subscribeDynamicValue<unknown>(value as string, () => {})
  for (let waited = 0; subscription.value === undefined && waited < 10_000; waited += 20) await settle()
  const out = subscription.value
  subscription.unsubscribe()
  return out
}

async function sentences(rows: Row[]) {
  const components = cnMarketRegime().components
  const text = (id: string) =>
    withRows((components.find((item) => item.id === id) as unknown as { text: unknown }).text, rows)
  const resolve = async (value: unknown) => (await resolveWith(value)) as string
  const level = (id: string) =>
    withRows((components.find((item) => item.id === id) as unknown as { level: unknown }).level, rows)
  return {
    state: await resolve(text('stateAfter')),
    phase: await resolve(text('phaseAfter')),
    profit: await resolve(level('subProfit')),
  }
}

/** 评审给的同档综合分序列：第 2 天缺存档（没有分、没有档位），最后一天是今天。 */
const SCORES = [40, null, 50, 42, 48, 65, 43, 45]
const ROWS: Row[] = SCORES.map((score, index) => ({
  date: `2026-11-${String(index + 20).padStart(2, '0')}`,
  score,
  state: score === null ? null : 'range',
  phase: score === null ? null : 'repair',
  profit: null,
  speculation: null,
  resilience: null,
  trend: null,
}))

describe('环境总览的「然后呢」（#2644 评审）', { timeout: 30_000 }, () => {
  it('五日样本不因次日缺数被筛掉：+25 与 −5 两份，均值 +10、转好 50%；次日另按自己的 5 份算', async () => {
    const { state, phase } = await sentences(ROWS)
    // d3 的格式用真负号（U+2212）。次日：50→42、42→48、48→65、65→43、43→45，均值 (−8 + 6 + 17 − 22 + 2) ÷ 5 = −1.0。
    expect(state).toBe('近 250 日同档 6 天：次日平均 −1.0（5 天有数），5 日后平均 +10.0（2 天有数），50% 转好')
    expect(phase).toBe('同阶段 6 天：次日平均 −1.0（5 天有数），5 日后平均 +10.0（2 天有数），50% 转好')
  })
})

describe('环境总览的子分较前一天（#2644 浏览器走查）', { timeout: 30_000 }, () => {
  const day = (date: string, profit: number | null) => ({
    date,
    score: profit,
    state: 'range',
    phase: 'repair',
    profit,
    speculation: profit,
    resilience: profit,
    trend: profit,
  })
  it('昨天缺存档：跟再往前最近有数的那天比，写出那天', async () => {
    const { profit } = await sentences([
      day('2026-12-01', 40),
      day('2026-12-02', 50),
      day('2026-12-03', null),
      day('2026-12-04', 53),
    ])
    expect(profit).toBe('较 12-02 +3')
  })
  it('昨天有数：写「较昨日」', async () => {
    const { profit } = await sentences([day('2026-12-02', 50), day('2026-12-03', 47), day('2026-12-04', 44)])
    expect(profit).toBe('较昨日 −3')
  })
})

describe('梯队五项的写法（#2644 浏览器走查：窄格子里名字与档位词折行）', () => {
  it('比率两项按百分比写、满格 1，名字里不挂「（%）」；档位词是「87 分位」这样的短写', () => {
    const components = cnRegimeLadder().components as unknown as Record<string, unknown>[]
    const gauge = (id: string) => components.find((item) => item.id === id)!
    for (const id of ['ladderPromoRate', 'ladderCompleteness']) {
      expect(gauge(id)).toMatchObject({ format: 'percent', max: 1 })
      expect(gauge(id).label).not.toContain('%')
    }
    expect(JSON.stringify(components)).not.toContain('这段时间的第')
    expect(JSON.stringify(components)).toContain("' ' + '分位'")
  })
})

describe('阶段规律：区间开头被截断的那一段（#2644 审查）', { timeout: 30_000 }, () => {
  it('天数按连续天数算，起点写「早于」', async () => {
    const rows: Row[] = [
      { date: '2026-12-01', phase: 'ice', phaseDays: 60 },
      { date: '2026-12-02', phase: 'ice', phaseDays: 61 },
      { date: '2026-12-03', phase: 'repair', phaseDays: 1 },
    ]
    const components = cnRegimePhases().components as unknown as { id: string; rows?: unknown }[]
    const segments = await resolveWith(withRows(components.find((item) => item.id === 'segments')!.rows, rows))
    expect((segments as { rows: Row[] }).rows).toMatchObject([
      { from: '早于 2026-12-01', to: '2026-12-02', days: 61 },
      { from: '2026-12-03', to: '2026-12-03', days: 1 },
    ])
  })
})

describe('阶段规律的排版（#2644 浏览器走查）', () => {
  it('阶段统计与逐段两张表放进一个 Sidebar：宽格子里左右排，窄了上下叠', () => {
    const components = cnRegimePhases().components as unknown as Record<string, unknown>[]
    expect(components.find((item) => item.id === 'tables')).toMatchObject({
      component: 'Sidebar',
      children: ['habits', 'segments'],
    })
  })
})

describe('单行或边界数据下的分位计算（#3739 RC-13）', { timeout: 30_000 }, () => {
  const singleRow: Row[] = [
    {
      date: '2026-12-25',
      score: 62,
      state: 'strong',
      phase: 'repair',
      phaseDays: 3,
      profit: 60,
      speculation: 55,
      resilience: 65,
      trend: 68,
      maxStreak: 4,
      firstBoard: 45,
      ge2: 12,
      promoRate: 0.3,
      completeness: 0.8,
    },
  ]

  it('环境总览单行时不把 NaN 拼进标题，多行时照常写百分位', async () => {
    const headlineOf = async (rows: Row[]) => {
      const components = cnMarketRegime().components as unknown as { id: string; text?: unknown }[]
      const text = withRows(components.find((item) => item.id === 'headline')!.text, rows)
      return (await resolveWith(text)) as string
    }
    const single = await headlineOf(singleRow)
    expect(single).not.toContain('NaN')
    expect(single).not.toContain('百分位')

    const multi = await headlineOf([{ ...singleRow[0], date: '2026-12-24', score: 40 }, singleRow[0]])
    expect(multi).not.toContain('NaN')
    expect(multi).toContain('百分位')
  })

  it('梯队五项单行时不把 NaN 拼进分位档位，多行时照常写分位', async () => {
    const levelOf = async (rows: Row[]) => {
      const components = cnRegimeLadder().components as unknown as { id: string; level?: unknown }[]
      const level = withRows(components.find((item) => item.id === 'ladderMaxStreak')!.level, rows)
      return (await resolveWith(level)) as string
    }
    expect(await levelOf(singleRow)).toBe('')
    expect(await levelOf([{ ...singleRow[0], date: '2026-12-24', maxStreak: 2 }, singleRow[0]])).toBe('100 分位')
  })
})
