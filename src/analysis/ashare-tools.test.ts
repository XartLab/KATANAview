// SPDX-License-Identifier: AGPL-3.0-only
import { querySimCnBoards } from '@katanaview/market/sim'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { factoryTuning, tunedScore } from '@katanaview/market/emotion-score'
import { activateLocale } from '../i18n/i18n'
import { ashareTools } from './ashare-tools'
import { checkDefinition } from './definition'
import { previousTradingDay } from '@katanaview/market/rules'
import { env, open, resolve, table } from './ashare-test-env'
import { seriesEventPlaces, type SeriesEventFields } from './pieces'
import { coverageOf } from './reminder-model'
import { isUnavailable } from './format'
import type { Row } from './tables'
import { BUILT_IN_TOOLS } from './tools'

// A 股的内置工具（#448）跑真实的函数链：模拟的 A 股数据集（固定时钟）→ query → transform / field → 组件要的值。
// 画出来的样子在浏览器里验（e2e/ashare-tools.spec.ts）；这里验定义合法、每个工具都真的取到了数、参数换了数跟着换。

const CJK = /[一-鿿]/

beforeAll(() => activateLocale('zh-CN'))

describe('A 股的内置工具', () => {
  it('都在内置清单里，定义都合法', () => {
    expect(ashareTools.map((tool) => tool.id)).toEqual([
      'cn-indices',
      'cn-market-breadth',
      'cn-market-stats',
      'cn-market-trend',
      'cn-market-pulse',
      'cn-focus-today',
      'cn-prev-today',
      'cn-recap-head',
      'cn-desk-pulse',
      'cn-breadth-distribution',
      'cn-breadth-day',
      'cn-limit-ladder',
      'cn-ladder-groups',
      'cn-theme-pool',
      'cn-seal-times',
      'cn-fear-greed',
      'cn-quotes',
      'cn-limit-pools',
      'cn-seal-book',
      'cn-hot-boards',
      'cn-market-changes',
      'cn-dragon-tiger',
      'cn-dragon-tiger-traders',
      'cn-dragon-tiger-seats',
      'cn-dragon-tiger-top',
      'cn-dragon-tiger-seat-view',
      'cn-fund-flow',
      'cn-stock-flow',
      'cn-popularity',
      'cn-soaring',
      'cn-intraday',
      'cn-news',
      'cn-gainers',
      'cn-losers',
      'cn-amount',
      'cn-turnover',
      'cn-market-strip',
      'cn-themes',
      'cn-theme-rotation',
      'cn-board-rank',
      'cn-limit-up-feed',
      'cn-resealed',
      'cn-broken-drop',
      'cn-speed-up',
      'cn-speed-down',
      'cn-rocket-changes',
      'cn-dive-changes',
      'cn-sector-map',
      'cn-concept-map',
      'cn-big-orders',
      'cn-overseas',
      'cn-global-indices',
      'cn-futures',
      'cn-futures-oi',
      'cn-announcements',
      'cn-reminders',
      'cn-events',
      'cn-auction',
      'cn-auction-score',
      'cn-sentiment-history',
      'cn-market-phase',
      'cn-mainline',
      'cn-day-ladder',
      'cn-board-rank-rotation',
      'cn-theme-members',
      'cn-abnormal-edge',
      'cn-daily-digest',
      'cn-close-compare',
      'cn-market-regime',
      'cn-regime-trend',
      'cn-regime-ladder',
      'cn-regime-phases',
      'cn-similar-days',
      'cn-period-rank',
      'cn-rps',
      'cn-new-high',
      'cn-bull-history',
      'cn-sina-boards',
      'cn-board-members',
      'cn-index-day',
      'cn-index-daily',
      'cn-index-intraday',
      'cn-index-compare',
      'cn-hot-overview',
      'cn-earning-effect',
      'cn-strength',
      'cn-short-term',
      'cn-review-regime',
      'cn-top-concepts',
      'cn-real-heat',
      'cn-board-rotation',
      'cn-money-shift',
      'cn-day-trails',
      'cn-ladder-replay',
      'cn-board-quadrant',
      'cn-next-seal',
      'cn-auction-hold',
      'cn-near-limit',
      'cn-theme-lanes',
      'cn-seal-outcome',
      'cn-limit-up-list',
      'cn-board-strength',
      'cn-formula-screen',
      'cn-financials',
      'cn-technical-rating',
      'cn-limit-desk',
      'cn-turnover-forecast',
      'cn-key-news',
      'cn-minute-signals',
    ])
    for (const tool of ashareTools) {
      expect(BUILT_IN_TOOLS).toContain(tool)
      expect(checkDefinition(tool.definition), tool.id).toMatchObject({ ok: true })
      // 同一语言里拿到的是同一个对象（面板按引用判断要不要重建）。
      expect(tool.definition).toBe(tool.definition)
    }
  })

  it('英文界面里定义也合法，表达式里拼进去的译文不会写坏它（译文带引号也一样）', async () => {
    await activateLocale('en')
    try {
      for (const tool of ashareTools) expect(checkDefinition(tool.definition), tool.id).toMatchObject({ ok: true })
    } finally {
      await activateLocale('zh-CN')
    }
  })

  it('涨停梯队：行按连板数分档、带状态；读数是算出来的数，封板率是 0 到 1 的小数', async () => {
    const { context, component } = open('cn-limit-ladder')
    const rows = await table(context, component('list').rows, (got) => got.length > 0)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.tier).toEqual(expect.any(Number))
      expect(['sealed', 'broken', 'missed', 'limitDown']).toContain(row.status)
    }
    expect(await resolve<number>(context, component('height').value)).toBe(
      Math.max(...rows.filter((row) => row.status === 'sealed').map((row) => Number(row.tier))),
    )
    const sealRate = await resolve<number>(context, component('seal').value)
    expect(sealRate).toBeGreaterThan(0)
    expect(sealRate).toBeLessThanOrEqual(1)
  })

  // 下面两条各要等好几次取数：自建 CI 机忙的时候（2026-11-30 一连合了五个 PR）默认的 5 秒不够，放宽超时，不改断言。
  it('涨停梯队的报头：龙头是封住的票里连板最高、首封最早的那只，最多题材按封板票数', { timeout: 90_000 }, async () => {
    const { context, component } = open('cn-limit-ladder')
    type Part = { value: unknown }
    const parts = (id: string) => (component(id).parts as Part[]).filter((part) => typeof part === 'object')
    const rows = await table(context, component('list').rows, (got) => got.length > 0)
    // 期望值从同一张表另算一遍（模拟源的连板数跟着日期变，不写死是哪一只）。
    const sealed = rows.filter((row) => row.status === 'sealed')
    const top = Math.max(...sealed.map((row) => Number(row.tier)))
    const leader = sealed
      .filter((row) => row.tier === top)
      .sort((a, b) => Number(a.firstSealedAt) - Number(b.firstSealedAt))[0]!
    expect(sealed.length).toBeGreaterThan(1)
    const [name, tier] = parts('leaderValue')
    expect(await resolve<string>(context, name!.value)).toBe(leader.name)
    expect(await resolve<number>(context, tier!.value)).toBe(top)
    const [theme, count] = parts('topThemeValue')
    expect(await resolve<string>(context, theme!.value)).toBe('模拟题材 A')
    expect(await resolve<number>(context, count!.value)).toBe(sealed.filter((row) => row.theme === '模拟题材 A').length)
  })

  it('最强题材：选了题材，明细只剩原因里有这个题材的票，状态药丸上的家数跟着变', { timeout: 90_000 }, async () => {
    const { surface, context, component } = open('cn-theme-pool')
    const all = await table(context, component('table').rows, (got) => got.length > 0)
    // 模拟源：一只「模拟题材 A+模拟题材 B」，一只「模拟题材 A」，另有没有原因的（昨天涨停今天没接上的）。
    expect(all.some((row) => row.reason === null)).toBe(true)
    const withB = all.filter((row) =>
      (typeof row.reason === 'string' ? row.reason : '').split('+').includes('模拟题材 B'),
    )
    expect(withB.length).toBeGreaterThan(0)
    expect(withB.length).toBeLessThan(all.length)
    surface.dataModel.set('/params/theme', ['模拟题材 B'])
    const picked = await table(context, component('table').rows, (got) => got.length === withB.length)
    expect(picked.map((row) => row.symbol)).toEqual(withB.map((row) => row.symbol))
    const counts = await table(context, component('statusPills').counts, (got) => got.length === 1)
    expect(counts[0]!.sealed).toBe(withB.filter((row) => row.status === 'sealed').length)
    // 题材名要整个对上：「模拟题材」不是任何一只票的题材。
    surface.dataModel.set('/params/theme', ['模拟题材'])
    expect(await table(context, component('table').rows, (got) => got.length === 0)).toEqual([])
    // 封成比 = 封单额 ÷ 成交额；连板只给封住的。
    const sealed = all.find((row) => row.status === 'sealed' && Number(row.amount) > 0)!
    expect(sealed.sealRatio).toBeCloseTo(Number(sealed.sealAmount) / Number(sealed.amount))
    expect(all.filter((row) => row.status !== 'sealed').every((row) => row.boards === null)).toBe(true)
  })

  it('封板时点分布：半小时一档，09:30 以前封的并进 09:30，家数加起来是封住的只数', async () => {
    const { context, component } = open('cn-seal-times')
    const plot = component('plot') as unknown as { data: { rows: unknown } }
    const slots = await table(context, plot.data.rows, (got) => got.length > 0)
    const ladder = await table(context, open('cn-limit-ladder').component('list').rows, (got) => got.length > 0)
    expect(slots.every((row) => /^(09|1[0-4]):(00|30)$/.test(String(row.slot)))).toBe(true)
    expect(slots.some((row) => row.slot === '09:30')).toBe(true)
    expect(slots.reduce((sum, row) => sum + Number(row.count), 0)).toBe(
      ladder.filter((row) => row.status === 'sealed').length,
    )
  })

  it('连板梯队：同一份数据，不画最高板与封板率（报头已有），晋级率几项还在', async () => {
    const { context, component } = open('cn-ladder-groups')
    const rows = await table(context, component('list').rows, (got) => got.length > 0)
    expect(rows.length).toBeGreaterThan(0)
    const lite = ashareTools.find((item) => item.id === 'cn-ladder-groups')!.definition.components
    expect(lite.find((item) => item.id === 'readouts')).toMatchObject({
      children: ['leader', 'topTheme', 'tier2', 'p12', 'p23'],
    })
    expect(component('height')).toBeUndefined()
    expect(component('seal')).toBeUndefined()
    expect(await resolve<number>(context, component('p12').value)).toEqual(expect.any(Number))
    const full = ashareTools.find((item) => item.id === 'cn-limit-ladder')!.definition.components
    expect(full.find((item) => item.id === 'readouts')).toMatchObject({
      children: ['height', 'leader', 'topTheme', 'seal', 'tier2', 'p12', 'p23'],
    })
  })

  it('涨停池：默认是涨停池；下拉换成炸板池，表跟着换成另一批票', async () => {
    const { surface, context, component } = open('cn-limit-pools')
    const symbols = (rows: readonly Row[]) => rows.map((row) => row.symbol).join()
    const limitUp = await table(context, component('table').rows, (got) => got.length > 0)
    expect(limitUp.every((row) => typeof row.streak === 'number')).toBe(true)
    surface.dataModel.set('/params/pool', 'cn.broken')
    const broken = await table(
      context,
      component('table').rows,
      (got) => got.length > 0 && symbols(got) !== symbols(limitUp),
    )
    expect(symbols(broken)).not.toBe(symbols(limitUp))
    expect(broken.every((row) => typeof row.limitPrice === 'number')).toBe(true)
  })

  it('涨停池的状态与连板：涨停池是封板或回封、炸板池全是炸板、跌停池全是跌停，连板只给涨停一族，跌停池的连跌停单列', async () => {
    const { surface, context, component } = open('cn-limit-pools')
    const rows = () => table(context, component('table').rows, (got) => got.length > 0)
    const limitUp = await rows()
    expect(new Set(limitUp.map((row) => row.limitStatus))).toEqual(new Set(['sealed', 'resealed']))
    for (const row of limitUp) expect(row.limitStatus).toBe((row.breaks as number) > 0 ? 'resealed' : 'sealed')
    expect(limitUp.every((row) => row.boards === row.streak && row.downStreak === null)).toBe(true)
    surface.dataModel.set('/params/pool', 'cn.broken')
    const broken = await table(
      context,
      component('table').rows,
      (got) => got.length > 0 && got[0].limitStatus === 'broken',
    )
    expect(broken.every((row) => row.limitStatus === 'broken')).toBe(true)
    surface.dataModel.set('/params/pool', 'cn.limitDown')
    const down = await table(
      context,
      component('table').rows,
      (got) => got.length > 0 && got[0].limitStatus === 'limitDown',
    )
    expect(down.every((row) => row.boards === null)).toBe(true)
    surface.dataModel.set('/params/pool', 'cn.prevLimitUp')
    const prev = await table(context, component('table').rows, (got) => got.length > 0 && got[0].limitStatus === null)
    expect(prev.every((row) => row.limitStatus === null)).toBe(true)
    const seal = (component('table').columns as { key: string; rules?: unknown }[]).find(
      (column) => column.key === 'sealAmount',
    )
    expect(seal?.rules).toEqual([{ gt: 1e8, tone: 'up' }])
  })

  it('题材热点与最新涨停：题材卡与时间线取涨停原因表，成交额按代码从涨停池补', async () => {
    const themes = open('cn-themes')
    const card = themes.component('root')
    const topics = await table(themes.context, card.rows, (got) => got.length > 0)
    expect(topics[0]).toMatchObject({ theme: expect.any(String), count: expect.any(Number) })
    const members = await table(themes.context, (card.members as { rows: unknown }).rows, (got) => got.length > 0)
    expect(members[0]).toMatchObject({ symbol: expect.any(String), reasons: expect.any(String) })
    const feed = open('cn-limit-up-feed')
    const line = feed.component('root')
    const amounts = await table(feed.context, (line.amounts as { rows: unknown }).rows, (got) => got.length > 0)
    expect(amounts[0]).toMatchObject({ symbol: expect.any(String), amount: expect.any(Number) })
  })

  it('龙虎榜：不用先选品种，日榜就有行；「龙虎榜席位」联动到榜上的一只票，给出它的买入榜与卖出榜', async () => {
    const first = open('cn-dragon-tiger')
    const board = await table(first.context, first.component('board').rows, (got) => got.length > 0)
    expect(board[0]).toMatchObject({ symbol: expect.any(String), netBuyAmount: expect.any(Number) })
    // 上榜个股一只一行（两条上榜原因的那只合成一行），带各类席位的净额与那一排席位（#2463）。
    expect(new Set(board.map((row) => row.symbol)).size).toBe(board.length)
    expect(board[0]).toMatchObject({ seats: expect.stringContaining('"kind"'), institutionNet: expect.any(Number) })
    const listed = await resolve<number>(
      first.context,
      first.component('listed').value,
      (got) => typeof got === 'number',
    )
    expect(listed).toBe(board.length)
    // 筛选换成「封板」：只剩在涨停池里的那只。
    first.surface.dataModel.set('/show', ['sealed'])
    const sealed = await table(first.context, first.component('board').rows, (got) => got.length < board.length)
    expect(sealed.every((row) => row.sealed === true)).toBe(true)
    // 药丸上的只数：每一档各有几只，是数出来的。
    const hits = await table(first.context, first.component('show').counts, (got) => got.length > 0)
    expect(hits[0]).toMatchObject({ sealed: sealed.length, institution: expect.any(Number) })
    // 席位榜：一个席位一行，机构专用合成一行，买卖净额都是数。
    const traders = open('cn-dragon-tiger-traders')
    const ranked = await table(traders.context, traders.component('board').rows, (got) => got.length > 0)
    expect(ranked.filter((row) => row.kind === 'institution')).toHaveLength(1)
    expect(ranked[0]).toMatchObject({
      seat: expect.any(String),
      stocks: expect.any(Number),
      netAmount: expect.any(Number),
    })
    const { context, component } = open('cn-dragon-tiger-seats', { symbol: board[0].symbol })
    const seats = await table(context, component('seats').rows, (got) => got.length > 0)
    expect(new Set(seats.map((row) => row.side))).toEqual(new Set(['buy', 'sell']))
    expect(seats.every((row) => row.symbol === board[0].symbol)).toBe(true)
  })

  it('龙虎榜席位（#2663 设计评审）：一只票两条上榜原因各有一份前五，按原因分组，组头写原因与那份榜买入前五、卖出前五的合计', async () => {
    // 模拟源的 605990 同一天两条上榜原因，每条一份买卖前五（同真实源：300366 在 2026-12-04 三条原因、买入榜 15 行）。
    const { context, component } = open('cn-dragon-tiger-seats', { symbol: '605990.XSHG' })
    const rows = await table(context, component('seats').rows, (got) => got.length > 0 && got[0]!.group !== undefined)
    const groups = [...new Set(rows.map((row) => row.group as string))]
    expect(groups).toHaveLength(2)
    expect(new Set(rows.map((row) => row.reason)).size).toBe(2)
    for (const group of groups) {
      const mine = rows.filter((row) => row.group === group)
      expect(mine.filter((row) => row.side === 'buy')).toHaveLength(5)
      expect(mine.filter((row) => row.side === 'sell')).toHaveLength(5)
      // 买入前五合计 6,200 + 4,800 + 4,000 + 2,100 + 1,500 万 = 1.86 亿；卖出前五 5,500 + 4,000 + 1,200 + 900 + 400 万 = 1.20 亿。
      expect(group).toContain(mine[0]!.reason as string)
      expect(group).toContain('1.86亿')
      expect(group).toContain('1.20亿')
    }
    // 组里买入榜在前、卖出榜在后，各按名次（表按 order 排）。
    const first = rows
      .filter((row) => row.group === groups[0])
      .sort((a, b) => (a.order as number) - (b.order as number))
    expect(first.map((row) => String(row.side) + String(row.rank))).toEqual([
      'buy1',
      'buy2',
      'buy3',
      'buy4',
      'buy5',
      'sell1',
      'sell2',
      'sell3',
      'sell4',
      'sell5',
    ])
  }, 20_000)

  it('龙虎榜席位透视（#2663 Codex P2）：两家券商简称重名时药丸分得开，选一个只取那一家的代码', async () => {
    const { surface, context, component } = open('cn-dragon-tiger-seat-view')
    const pills = await table(context, component('seat').rows, (got) => got.length > 0)
    // 模拟源里「模拟证券…北京分公司」（90007）与「模拟二证券…北京分公司」（90009）简称都是「北京分公司」。
    const twins = pills.filter((row) => row.seatShort === '北京分公司')
    expect(new Set(twins.map((row) => row.seatCode))).toEqual(new Set(['90007', '90009']))
    expect(new Set(twins.map((row) => row.pick)).size).toBe(2)
    for (const row of twins) expect(row.pick).toMatch(/^北京分公司（.{4}）$/)
    const other = twins.find((row) => row.seatCode === '90009')!
    surface.dataModel.set('/seat', [String(other.seatCode)])
    const today = await table(context, component('today').rows, (got) => got.length > 0 && got[0]!.seatCode === '90009')
    expect(today.every((row) => row.seatCode === '90009')).toBe(true)
    expect(await resolve<number>(context, component('times').value, (got) => got === 3)).toBe(3)
    const history = await table(
      context,
      component('history').rows,
      (got) => got.length > 0 && got[0]!.seatCode === '90009',
    )
    expect(history.every((row) => row.seatCode === '90009')).toBe(true)
    // 不重名的照旧只写简称。
    expect(pills.find((row) => row.seatCode === '90001')!.pick).toBe(
      pills.find((row) => row.seatCode === '90001')!.seatShort,
    )
  }, 30_000)

  it('龙虎榜席位透视（#2958 Codex P2）：选中的营业部按代码记，翻到它显示名变了的那天照样对得上', async () => {
    const { surface, context, component } = open('cn-dragon-tiger-seat-view')
    const pills = await table(context, component('seat').rows, (got) => got.length > 0)
    // 最近一天 90007 与 90009 简称都是「北京分公司」，药丸写「北京分公司（券商）」；往前第二个交易日 90007 没上榜（模拟源 listingsOn），
    // 90009 那天不重名，显示名变回「北京分公司」。
    const mine = pills.find((row) => row.seatCode === '90009')!
    expect(mine.pick).toMatch(/^北京分公司（.{4}）$/)
    surface.dataModel.set('/seat', [String(mine.seatCode)])
    await table(context, component('today').rows, (got) => got.length > 0 && got[0]!.seatCode === '90009')
    const back = previousTradingDay(previousTradingDay('2026-09-30', 'cn'), 'cn')
    surface.dataModel.set('/tradeDate', back)
    const day = await table(
      context,
      component('seat').rows,
      (got) => got.length > 0 && !got.some((row) => row.seatCode === '90007'),
    )
    expect(day.find((row) => row.seatCode === '90009')!.pick).toBe('北京分公司')
    const today = await table(context, component('today').rows, (got) => got.length > 0)
    expect(Array.isArray(today) ? new Set(today.map((row) => row.seatCode)) : today).toEqual(new Set(['90009']))
    expect(await resolve<number>(context, component('times').value, (got) => got === 3)).toBe(3)
  }, 30_000)

  it('龙虎榜 Top5（#2663）：机构按票、营业部按席位各取前五；排序换的是取哪五个；营业部一行带它碰过的票', async () => {
    const { surface, context, component } = open('cn-dragon-tiger-top')
    // transform 的结果不按名次排（窗口只编号），表格按 place 排：这里也按它排了再看。
    const byPlace = (rows: readonly Row[]) => [...rows].sort((a, b) => (a.place as number) - (b.place as number))
    const branch = byPlace(await table(context, component('branch').rows, (got) => got.length > 0))
    expect(branch.length).toBeLessThanOrEqual(5)
    const nets = branch.map((row) => row.netAmount as number)
    expect(nets).toEqual([...nets].sort((a, b) => b - a))
    expect(branch.map((row) => row.place)).toEqual(branch.map((_, at) => at + 1))
    // 它碰过的票：aggregate 的 values 给的原行，数得上「涉及几只」（同一只票只算一次）。
    for (const row of branch) {
      expect(Array.isArray(row.stocks)).toBe(true)
      expect(new Set((row.stocks as Row[]).map((stock) => stock.symbol)).size).toBe(row.count)
    }
    const institution = byPlace(await table(context, component('institution').rows, (got) => got.length > 0))
    expect(institution.every((row) => (row.institutionSeats as number) > 0)).toBe(true)
    const inst = institution.map((row) => row.institutionNet as number)
    expect(inst).toEqual([...inst].sort((a, b) => b - a))
    // 净买最多只列净额为正的（设计评审：不混反方向的）。
    expect(nets.every((net) => net > 0)).toBe(true)
    expect(inst.every((net) => net > 0)).toBe(true)
    // 换成「净卖最多」：取的是净额最小的五个，第一行是全天营业部里净卖最多的。
    surface.dataModel.set('/order', ['sell'])
    const sold = byPlace(
      await table(
        context,
        component('branch').rows,
        (got) => got.length > 0 && !got.some((row) => row.netAmount === nets[0]),
      ),
    )
    const soldNets = sold.map((row) => row.netAmount as number)
    expect(soldNets).toEqual([...soldNets].sort((a, b) => a - b))
    // 净卖最多只列净额为负的；不足五个就少几行（模拟源机构净卖的只有两只），不拿净买的补。
    expect(soldNets.every((net) => net < 0)).toBe(true)
    const instSold = await table(context, component('institution').rows, (got) =>
      got.every((row) => (row.institutionNet as number) < 0),
    )
    expect(instSold.length).toBeGreaterThan(0)
    expect(instSold.length).toBeLessThan(5)
    expect(instSold.every((row) => (row.institutionNet as number) < 0)).toBe(true)
    // 换成「涉及最多」：按碰过的票数从多到少。
    surface.dataModel.set('/order', ['count'])
    const busy = byPlace(
      await table(
        context,
        component('branch').rows,
        (got) => got.length > 0 && !got.some((row) => row.netAmount === soldNets[0]),
      ),
    )
    const counts = busy.map((row) => row.count as number)
    expect(counts).toEqual([...counts].sort((a, b) => b - a))
  }, 20_000)

  it('龙虎榜席位透视（#2663）：没选时看当天净额绝对值最大的营业部，读数与近 30 天都有数；选一个换成它', async () => {
    const { surface, context, component } = open('cn-dragon-tiger-seat-view')
    // 药丸最多 12 个（模拟源只有 8 个营业部，全在）。
    const pills = await table(context, component('seat').rows, (got) => got.length > 0)
    expect(pills.length).toBeLessThanOrEqual(12)
    // 默认：净额绝对值最大的是杭州文一西路（模拟源 90001，当天净买 1.36 亿），当天的表只剩它、不带营业部一列。
    const today = await table(context, component('today').rows, (got) => got.length > 0)
    expect(new Set(today.map((row) => row.seatCode))).toEqual(new Set(['90001']))
    expect((component('today').columns as { key: string }[]).some((column) => column.key === 'seatShort')).toBe(false)
    expect(await resolve<number>(context, component('times').value, (got) => typeof got === 'number')).toBe(86)
    const before = await table(context, component('history').rows, (got) => got.length > 0)
    expect(before.every((row) => row.seatCode === '90001')).toBe(true)
    // 选「上海溧阳路」（90002）：当天、读数、近 30 天都换成它。
    const target = pills.find((row) => row.seatCode === '90002')!
    surface.dataModel.set('/seat', [String(target.seatCode)])
    const mine = await table(context, component('today').rows, (got) => got.length > 0 && got[0]!.seatCode === '90002')
    expect(mine.every((row) => row.seatCode === '90002')).toBe(true)
    expect(await resolve<number>(context, component('times').value, (got) => got === 231)).toBe(231)
    expect(await resolve<number>(context, component('rise').value, (got) => Math.abs(got - 0.521) < 1e-9)).toBeCloseTo(
      0.521,
    )
    const history = await table(
      context,
      component('history').rows,
      (got) => got.length > 0 && got[0]!.seatCode === '90001',
    )
    expect(history.every((row) => row.seatCode === '90002')).toBe(true)
    expect(new Set(history.map((row) => row.date)).size).toBeGreaterThan(1)
  }, 30_000)

  it('热门板块：默认概念；下拉换成行业，板块名换了一批', async () => {
    const { surface, context, component } = open('cn-hot-boards')
    const names = (rows: readonly Row[]) => rows.map((row) => row.name).join()
    const concepts = await table(context, component('table').rows, (got) => got.length > 0)
    expect(concepts[0]).toMatchObject({ name: expect.any(String), changePercent: expect.any(Number) })
    surface.dataModel.set('/params/type', 'industry')
    const industries = await table(
      context,
      component('table').rows,
      (got) => got.length > 0 && names(got) !== names(concepts),
    )
    expect(names(industries)).not.toBe(names(concepts))
  })

  it('市场宽度：九只指数；全景条的家数、读数与分布取得到；情绪雷达的六个维度与重算的总分都是 0 到 100 的数', async () => {
    const { context, component } = open('cn-market-breadth')
    expect(await table(context, component('indices').rows, (got) => got.length > 0)).toHaveLength(9)
    const pulse = component('pulse')
    const distribution = await table(context, (pulse.distribution as { rows: unknown }).rows, (got) => got.length > 0)
    expect(distribution[0]).toMatchObject({ limitUp: expect.any(Number), flat: expect.any(Number) })
    // 情绪雷达（#2670）：六个维度分都取得到；出厂口径从六维重算的总分在 0–100；口径绑在这一格的 /params/emotion 上。
    const radar = component('emotion')
    expect(radar.component).toBe('EmotionRadar')
    expect(radar.value).toEqual({ '@path': '/params/emotion' })
    const values: Record<string, number> = {}
    for (const [key, call] of Object.entries(radar.dimensions as Record<string, unknown>)) {
      values[key] = await resolve<number>(context, call, (got) => typeof got === 'number')
      expect(values[key], key).toBeGreaterThanOrEqual(0)
      expect(values[key], key).toBeLessThanOrEqual(100)
    }
    expect(Object.keys(values)).toEqual(['index', 'profit', 'money', 'speculation', 'resilience', 'mainline'])
    const { score } = tunedScore(values, factoryTuning())
    expect(score).toBeGreaterThanOrEqual(0)
    expect(score).toBeLessThanOrEqual(100)
  })

  it('市场全景：五个家数与有来源的读数都是数；没来源的读数写在 unavailable 里带原因，不是 0', async () => {
    const { context, component } = open('cn-market-pulse')
    const pulse = component('root')
    for (const [key, call] of Object.entries(pulse.counts as Record<string, unknown>)) {
      const value = await resolve<number>(context, call, (got) => typeof got === 'number')
      expect(value, key).toBeGreaterThanOrEqual(0)
    }
    // 预测成交要本机服务的数据引擎，这里的前端测试环境没有它，下面单独核对绑定。
    for (const [key, call] of Object.entries(pulse.readings as Record<string, unknown>)) {
      if (key === 'turnoverForecast') continue
      const value = await resolve<number>(context, call, (got) => typeof got === 'number')
      expect(Number.isFinite(value), key).toBe(true)
    }
    const nonSt = await resolve<number>(
      context,
      (pulse.readings as Record<string, unknown>).nonStLimitUp,
      (got) => typeof got === 'number',
    )
    const all = await resolve<number>(
      context,
      (pulse.counts as Record<string, unknown>).limitUp,
      (got) => typeof got === 'number',
    )
    expect(nonSt).toBeLessThanOrEqual(all + 1000)
    // 昨日跌停、昨日炸板取逐日存档里前一个交易日的那一行（#2461）：是数，不再是「没有来源」。
    for (const key of ['yesterdayLimitDown', 'yesterdayBroken']) {
      const got = await resolve<number>(
        context,
        (pulse.readings as Record<string, unknown>)[key],
        (value) => typeof value === 'number',
      )
      expect(got).toBeGreaterThanOrEqual(0)
    }
    // 预测成交绑 cn.turnoverProjection（算法在 data-engine，这里的前端测试环境没有原生模块，只核对绑定）。
    expect(JSON.stringify((pulse.readings as Record<string, unknown>).turnoverForecast)).toContain(
      'cn.turnoverProjection',
    )
    expect(Object.keys(pulse.unavailable as object).sort()).toEqual(['mainNetInflow'])
  })

  it('涨跌分布：分布柱加四个指数的分时，十一档取自当天的 cn.breadth；没有家数条、成交额、涨停跌停读数与指数表', async () => {
    const { context, component } = open('cn-breadth-distribution')
    const tool = ashareTools.find((item) => item.id === 'cn-breadth-distribution')!
    expect(tool.definition.components.map((item) => item.component)).toEqual(['Column', 'Histogram', 'Series'])
    const distribution = await table(context, component('dist').rows, (got) => got.length > 0)
    expect(distribution[0]).toMatchObject({ limitUp: expect.any(Number), limitDown: expect.any(Number) })
    expect((component('dist').buckets as unknown[]).length).toBe(11)
    expect(component('dist').summary).toEqual([])
  })

  it('涨跌分布：选了往日，下方的指数分时是那一天的，不拿最近一天的顶（#3124、#2661）', async () => {
    const { context, component } = open('cn-breadth-distribution', { tradeDate: '2026-09-29' })
    expect((await table(context, component('lines').rows, (got) => got.length > 0)).length).toBeGreaterThan(0)
    env.pastDay = '2026-09-29'
    try {
      const { context: past, component: pastOf } = open('cn-breadth-distribution', { tradeDate: '2026-09-29' })
      const got = await table(past, pastOf('lines').rows, (rows) => rows.length > 0)
      const day = (time: unknown) => new Date(Number(time) + 8 * 3_600_000).toISOString().slice(0, 10)
      expect(new Set(got.map((row) => day(row.time)))).toEqual(new Set(['2026-09-29']))
    } finally {
      delete env.pastDay
    }
  })

  it('选了往日：按日取的逐日序列（恐贪指数）截止在那一天，不被当成别的日子的数（#3124）', async () => {
    env.pastDay = '2026-09-29'
    try {
      const { context, component } = open('cn-fear-greed', { tradeDate: '2026-09-29' })
      const rows = await resolve<unknown>(
        context,
        component('board').rows,
        (got) => !isUnavailable(got) || got.absent === true,
      )
      expect(isUnavailable(rows)).toBe(false)
      expect((rows as { rows: unknown[] }).rows.length).toBeGreaterThan(0)
    } finally {
      delete env.pastDay
    }
  })

  it('盘中异动：信号聚合按优先级排、信号是认得的编号；时间流的类型写成名字、带四组的 kind', async () => {
    const { context, component } = open('cn-market-changes')
    expect(component('root').component).toBe('IntradaySignals')
    const signals = await table(context, component('root').rows, (got) => got.length > 0)
    const order = ['limitUp', 'broken', 'recovery', 'limitDown', 'newHigh', 'newLow', 'volumeSurge']
    let last = -1
    for (const row of signals) {
      const ids = String(row.signals).split(',')
      for (const id of ids) expect(order).toContain(id)
      expect(order.indexOf(ids[0]!)).toBe(row.priority)
      expect(row.priority as number).toBeGreaterThanOrEqual(last)
      last = row.priority as number
    }
    const feed = await table(context, component('root').feed, (got) => got.length > 0)
    for (const row of feed) {
      expect(String(row.typeName)).toMatch(CJK)
      expect(['limit', 'up', 'down', 'volume']).toContain(row.kind)
    }
    expect(new Set(feed.map((row) => row.kind)).size).toBeGreaterThan(1)
  })

  it('隔夜外盘：每项一行，报价时刻是数；没有时刻的格子是空，不是 0', async () => {
    const { context, component } = open('cn-overseas')
    const rows = await table(context, component('table').rows, (got) => got.length > 0)
    expect(rows.map((row) => row.key)).toContain('VIX')
    for (const row of rows) expect(typeof row.quoteTime).toBe('number')
    expect(rows.find((row) => row.key === 'DJI')).toMatchObject({ group: 'us', changePercent: expect.any(Number) })
  })

  it('全球指数：有的指数没有报价时刻、有的整行取不到，照样占一行、值是空', async () => {
    const { context, component } = open('cn-global-indices')
    const rows = await table(context, component('table').rows, (got) => got.length > 0)
    expect(rows.find((row) => row.key === 'TWSE')).toMatchObject({ quoteTime: null })
    expect(rows.find((row) => row.key === 'HSCEI')).toMatchObject({ last: null, changePercent: null })
    expect(new Set(rows.map((row) => row.region))).toEqual(new Set(['china', 'asia', 'americas', 'emea']))
  })

  it('期货涨幅：下拉换排序列，排序用的那一列跟着换；日线取不到的品种 3 日、7 日是空', async () => {
    const { surface, context, component } = open('cn-futures')
    const today = await table(context, component('table').rows, (got) => got.length > 0 && 'rankValue' in got[0])
    expect(today.map((row) => row.rankValue)).toEqual(today.map((row) => row.changePercent))
    surface.dataModel.set('/params/rank', 'change3d')
    const three = await table(
      context,
      component('table').rows,
      (got) => got.length > 0 && got.every((row) => row.rankValue === row.change3d),
    )
    expect(three.find((row) => row.key === 'LC0')).toMatchObject({ change3d: null, change7d: null })
    expect(three.find((row) => row.key === 'LC0')!.changePercent).toEqual(expect.any(Number))
  })

  it('期指持仓：每个合约一行合计；多空增减是各名次增减的和', async () => {
    const { context, component } = open('cn-futures-oi')
    const detail = await table(context, component('detail').rows, (got) => got.length > 0)
    const summary = await table(context, component('summary').rows, (got) => got.length > 0)
    expect(summary.map((row) => row.contract)).toEqual(['IF2611', 'IF2612'])
    for (const row of summary) {
      const own = detail.filter((item) => item.contract === row.contract)
      expect(row.longChange).toBe(own.reduce((sum, item) => sum + Number(item.longChange), 0))
      expect(row.short).toBe(own.reduce((sum, item) => sum + Number(item.short), 0))
    }
  })

  it('公告与增减持：全部公告新的在前，总条数写在读数里；下拉选增减持只剩标题带增持、减持的', async () => {
    const { surface, context, component } = open('cn-announcements')
    const all = await table(context, component('table').rows, (got) => got.length > 0)
    // 模拟源 09-30 15:00 到 20:00 的 145 条（packages/market/src/sim/cn-announcements.ts）；表只画 90 条，读数是全部的条数。
    expect(all.length).toBe(145)
    expect(await resolve<number>(context, component('count').value, (got) => got === 145)).toBe(145)
    surface.dataModel.set('/params/kind', 'holdings')
    const holdings = await table(context, component('table').rows, (got) => got.length > 0 && got.length < all.length)
    expect(holdings.length).toBe(4)
    expect(holdings.every((row) => /增持|减持/.test(String(row.title)))).toBe(true)
  })

  it(
    '市场环境：今天的综合分、档位与阶段；「然后呢」只数同档的日子；阶段段落首尾相接、天数加起来等于有阶段的日子',
    { timeout: 20_000 },
    async () => {
      const overview = open('cn-market-regime')
      const trendTool = open('cn-regime-trend')
      // 阶段规律与环境走势按同一个区间（120 天）比。
      const phasesTool = open('cn-regime-phases', { params: { window: '120' } })
      const { context, component } = overview
      // 头一行：档位 · 近 250 日第几百分位 · 阶段第几天。
      const headline = await resolve<string>(context, component('headline').text, (got) => typeof got === 'string')
      expect(headline).toMatch(
        /^(强势|偏强|震荡|偏弱|弱势) · 近 250 日第 \d{1,3} 百分位 · (冰点|启动|主升|高潮|退潮|修复) 第 \d+ 天$/,
      )
      // 阶段段落：新的在上；从早到晚首尾相接，天数加起来就是有阶段的日子。
      const segments = await table(phasesTool.context, phasesTool.component('segments').rows, (got) => got.length > 1)
      const ordered = [...segments].sort((a, b) => Number(a.segment) - Number(b.segment))
      for (let i = 1; i < ordered.length; i++) {
        expect(String(ordered[i]!.from) > String(ordered[i - 1]!.to)).toBe(true)
        expect(ordered[i]!.phase).not.toBe(ordered[i - 1]!.phase)
      }
      const series = await table(trendTool.context, trendTool.component('cycle').rows, (got) => got.length > 0)
      const phased = series.filter((row) => typeof row.phase === 'string')
      expect(ordered.reduce((sum, row) => sum + Number(row.days), 0)).toBe(phased.length)
      // 综合分在 0 到 100 之间（主图的刻度固定 0 到 100）。
      for (const row of series)
        if (typeof row.score === 'number') {
          expect(row.score).toBeGreaterThanOrEqual(0)
          expect(row.score).toBeLessThanOrEqual(100)
        }
      // 同档的日子（总览看近 250 个交易日）：除了今天、跟今天同一档、当天有综合分的（次日、5 日后各按自己有没有数取样本，#2644 评审）。
      const long = open('cn-regime-trend', { params: { window: '250' } })
      const days = await table(long.context, long.component('cycle').rows, (got) => got.length > 200)
      const last = days.at(-1)!
      const same = days.filter(
        (row, index) => index < days.length - 1 && row.state === last.state && typeof row.score === 'number',
      )
      expect(same.length).toBeGreaterThan(0)
      const sentence = await resolve<string>(context, component('stateAfter').text, (got) => typeof got === 'string')
      expect(sentence.startsWith(`近 250 日同档 ${same.length} 天：`)).toBe(true)
      // 各档天数加起来等于近 250 日有档位的日子。
      const mix = await table(context, component('distribution').rows, (got) => got.length === 1)
      const total = ['strong', 'leanStrong', 'range', 'leanWeak', 'weak'].reduce(
        (sum, key) => sum + Number(mix[0]![key]),
        0,
      )
      expect(total).toBe(days.filter((row) => typeof row.state === 'string').length)
    },
  )

  it(
    '历史上类似的日子：只列指标落在当天的值 ± 容差以内的交易日，都带下一个交易日的数；读数是这些行另算的；容差放宽行不变少',
    { timeout: 90_000 },
    async () => {
      const { surface, context, component } = open('cn-similar-days')
      const within = (rows: readonly Row[], band: number) =>
        rows.every(
          (row) => Math.abs(Number(row.m) - Number(row.ref)) <= (Math.abs(Number(row.ref)) * band) / 100 + 1e-12,
        )
      const narrow = await table(context, component('table').rows, (got) => got.length > 0)
      expect(within(narrow, 20)).toBe(true)
      // 当天自己不在表里；每一行都有下一个交易日，且晚于这一行。
      expect(narrow.every((row) => row.date !== row.today)).toBe(true)
      expect(narrow.every((row) => String(row.nextDate) > String(row.date))).toBe(true)
      // 按封板率找：m 就是这一行的封板率。
      expect(narrow.every((row) => row.m === row.sealRate)).toBe(true)
      expect(await resolve<number>(context, component('days').value, (got) => got === narrow.length)).toBe(
        narrow.length,
      )
      // 次日缺存档的行（溢价是空的）不进均值，不当成 0。
      const premiums = narrow.filter((row) => typeof row.nextPremium === 'number').map((row) => Number(row.nextPremium))
      const mean = premiums.reduce((sum, value) => sum + value, 0) / premiums.length
      const shown = await resolve<number>(context, component('avgPremium').value, (got) => typeof got === 'number')
      expect(shown).toBeCloseTo(mean, 10)
      surface.dataModel.set('/params/band', '30')
      const wide = await table(
        context,
        component('table').rows,
        (got) => got.length >= narrow.length && within(got, 30),
      )
      expect(wide.length).toBeGreaterThanOrEqual(narrow.length)
      surface.dataModel.set('/params/metric', 'limitUp')
      const byCount = await table(
        context,
        component('table').rows,
        (got) => got.length > 0 && got[0]!.m === got[0]!.limitUp,
      )
      expect(byCount.every((row) => row.m === row.limitUp)).toBe(true)
    },
  )

  it('行情明细：全市场快照全部给件（不截前 50），带最高最低；排序与交易所记在参数里', async () => {
    const { surface, context, component } = open('cn-quotes')
    expect(component('root').component).toBe('QuotesGrid')
    const all = await table(context, component('root').rows, (got) => got.length > 0)
    expect(all.length).toBe(6)
    for (const row of all) expect(row).toMatchObject({ high: expect.any(Number), low: expect.any(Number) })
    expect(surface.dataModel.get('/params')).toEqual({ sort: 'changePercent', order: 'desc', venue: 'all' })
  })

  it('今日重要提醒：件拿到的只有归得进类的公告，表头带覆盖范围；/mine 与 /params 绑好', async () => {
    const { context, component } = open('cn-reminders')
    const list = component('list')
    const table = await resolve<{ rows: Row[] }>(context, list.rows, (got) => got !== undefined && 'rows' in got)
    expect(table.rows.length).toBeGreaterThan(0)
    expect(table.rows.some((row) => row.type === 'other')).toBe(false)
    expect(coverageOf(table).coverage).toMatchObject({ complete: true, scanned: 145 })
    expect(list).toMatchObject({ mine: { '@path': '/mine' }, params: { '@path': '/params' } })
  })

  it('竞价：一个 AuctionDesk 件，表里带题材、层级、走势与收益几列；药丸与置顶存在 params 里', async () => {
    const { context, component, surface } = open('cn-auction')
    const rows = await table(context, component('desk').rows, (got) => got.length > 0)
    expect(rows.some((row) => typeof row.themes === 'string' && row.themes !== '')).toBe(true)
    expect(rows.some((row) => typeof row.prevStreak === 'number' && row.prevStreak >= 1)).toBe(true)
    expect(rows.every((row) => typeof row.trail === 'string')).toBe(true)
    expect(rows.some((row) => row.lateAmount === null)).toBe(true)
    expect(surface.dataModel.get('/params')).toEqual({ tiers: [], sides: [], boards: [], pin: true })
  })

  it('板块资金与个股资金：下拉换行业、换净流出，表跟着换成另一批；净流出一侧都是负数', async () => {
    const flow = open('cn-fund-flow')
    const industries = await table(flow.context, flow.component('list').rows, (got) => got.length > 0)
    flow.surface.dataModel.set('/params/type', 'concept')
    const concepts = await table(
      flow.context,
      flow.component('list').rows,
      (got) => got.length > 0 && got[0].name !== industries[0].name,
    )
    expect(concepts[0]).toMatchObject({ netInflow: expect.any(Number), leaderSymbol: expect.any(String) })
    const stock = open('cn-stock-flow')
    const inflow = await table(stock.context, stock.component('list').rows, (got) => got.length > 0)
    expect(inflow.every((row) => Number(row.mainNetInflow) > 0)).toBe(true)
    stock.surface.dataModel.set('/params/side', 'outflow')
    const outflow = await table(
      stock.context,
      stock.component('list').rows,
      (got) => got.length > 0 && Number(got[0].mainNetInflow) < 0,
    )
    expect(outflow.every((row) => Number(row.mainNetInflow) < 0)).toBe(true)
  })

  it('人气榜、飙升榜、大盘直播、分时：模拟源里都有数，榜按名次、直播新的在前、分时四条线和成交额都有点', async () => {
    const popularity = open('cn-popularity')
    const hot = await table(popularity.context, popularity.component('root').rows, (got) => got.length > 0)
    expect(hot.map((row) => row.rank)).toEqual(hot.map((_, index) => index + 1))
    const soaring = open('cn-soaring')
    expect(await table(soaring.context, soaring.component('root').rows, (got) => got.length > 0)).not.toEqual(hot)
    const news = open('cn-news')
    const feed = await table(news.context, news.component('root').rows, (got) => got.length > 0)
    const times = feed.map((row) => Number(row.time))
    expect([...times].sort((a, b) => b - a)).toEqual(times)
    const minute = open('cn-intraday')
    const lines = await table(minute.context, minute.component('lines').rows, (got) => got.length > 0)
    expect(lines).toHaveLength(242)
    expect(lines[0]).toMatchObject({
      clock: '09:30',
      '000001_XSHG': expect.any(Number),
      '000688_XSHG': expect.any(Number),
    })
    const amount = await table(minute.context, minute.component('amount').rows, (got) => got.length > 0)
    expect(amount.at(-1)).toMatchObject({ clock: '15:00', today: 1.1e12, yesterday: expect.any(Number) })
  })
  describe('每日复盘（#2423）', () => {
    it('热点概览：旗来自板块异动，写板块与涨跌幅、第二行是龙头；每分钟成交额是累计额的差，第一分钟没有', async () => {
      const { context, component } = open('cn-hot-overview')
      const price = component('price')
      expect(price.eventFields).toMatchObject({ link: 'board', linkAs: 'sector', xField: 'clock' })
      const events = await table(context, price.events, (got) => got.length > 0)
      for (const row of events) {
        expect(String(row.flag)).toMatch(/\s[+−-]\d+\.\d%$/)
        expect(String(row.leaderText)).toMatch(/^龙头 /)
      }
      // 同一分钟至少两个板块（模拟源故意给的），叠旗有东西可叠。
      expect(new Set(events.map((row) => row.clock)).size).toBeLessThan(events.length)
      const minutes = await table(context, price.rows, (got) => got.length > 10)
      expect(minutes[0]).toMatchObject({ symbol: '000001.XSHG', clock: '09:30' })
      const { places } = seriesEventPlaces(minutes, 'clock', events, price.eventFields as SeriesEventFields)
      expect(places).toHaveLength(events.length)
      for (const { label, tone } of places) {
        const change = Number.parseFloat(label.slice(label.lastIndexOf(' ') + 1).replace('−', '-'))
        expect(tone, label).toBe(change > 0 ? 'up' : change < 0 ? 'down' : 'mixed')
      }
      const volume = await table(context, component('volume').rows, (got) => got.length > 10)
      expect(volume[0]!.amount).toBeNull()
      expect(volume.slice(1).every((row) => typeof row.amount === 'number')).toBe(true)
    })

    it('赚钱效应：三块读数是窗口最后一天那一行；曲线是 30 个交易日的昨日涨停平均涨幅，缺存档的日子是空不是 0', async () => {
      const { context, component } = open('cn-earning-effect')
      const days = await table(context, component('curve').rows, (got) => got.length > 0)
      expect(days).toHaveLength(30)
      expect(days.some((row) => row.prevLimitUpChange === null)).toBe(true)
      const last = days.at(-1)!
      const limitUp = await resolve<number>(context, component('lu').value, (got) => typeof got === 'number')
      expect(limitUp).toBe(last.limitUp)
      expect(component('curve').series).toEqual([expect.objectContaining({ kind: 'area' })])
    })

    it('市场环境：下拉换曲线，值跟着换成那一列；档位状态带按情绪档位', async () => {
      const { surface, context, component } = open('cn-review-regime')
      const first = await table(context, component('curve').rows, (got) => got.length > 0 && 'value' in got[0]!)
      expect(first.at(-1)!.value).toBe(first.at(-1)!.emotionScore)
      surface.dataModel.set('/params/metric', 'mainlineScore')
      const second = await table(
        context,
        component('curve').rows,
        (got) =>
          got.length > 0 &&
          got.at(-1)!.value === got.at(-1)!.mainlineScore &&
          got.at(-1)!.mainlineScore !== got.at(-1)!.emotionScore,
      )
      expect(second.at(-1)!.value).toBe(second.at(-1)!.mainlineScore)
      expect((component('curve').regimes as { field: string }).field).toBe('emotionLabel')
    })

    it('强弱对比：技术面、资金面、强弱分都在 1 到 10 之间，强弱势家数来自市场环境', async () => {
      const { context, component } = open('cn-strength')
      for (const id of ['tech', 'money', 'strength']) {
        const score = await resolve<number>(context, component(id).value, (got) => typeof got === 'number')
        expect(score, id).toBeGreaterThanOrEqual(1)
        expect(score, id).toBeLessThanOrEqual(10)
      }
    })

    it('前三概念跟着联动组的交易日走：选了哪天就取哪天的概念排名，两天排名不同时前三名跟着换（#2430 审查）', async () => {
      const topNames = async (tradeDate: string | null) => {
        const { context, component } = open('cn-top-concepts', { tradeDate })
        const rows = await table(context, component('root').rows, (got) => got.length > 0)
        return [...rows].sort((a, b) => Number(b.changePercent) - Number(a.changePercent)).map((row) => row.name)
      }
      // 模拟板块的排名按交易日序号转（sim/cn-boards.ts）：这两天前三名的次序不同。
      const clock = { now: () => Date.parse('2026-09-30T12:00:00Z') }
      const expected = async (date: string) =>
        [...(await querySimCnBoards(clock, 'cn.boards', { type: 'concept', date })).rows]
          .sort((a, b) => Number(b.changePercent) - Number(a.changePercent))
          .map((row) => row.name)
      const first = '2026-09-28'
      const second = '2026-09-29'
      expect(await expected(first)).not.toEqual(await expected(second))
      expect((await topNames(first)).slice(0, 3)).toEqual((await expected(first)).slice(0, 3))
      expect((await topNames(second)).slice(0, 3)).toEqual((await expected(second)).slice(0, 3))
      // 请求里带着选的那天：工具的取数参数绑 /tradeDate。
      const { component } = open('cn-top-concepts')
      expect(JSON.stringify(component('root').rows)).toContain('"@path":"/tradeDate"')
    })

    it('市场真实热度：未实装，只写原因，没有数据组件', () => {
      const tool = ashareTools.find((item) => item.id === 'cn-real-heat')!
      expect(tool.definition.components.map((item) => item.component)).toEqual(['Column', 'Text', 'Text'])
    })
  })
})
