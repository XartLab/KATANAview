// SPDX-License-Identifier: AGPL-3.0-only
// A 股异动规则的判定（#3038）。金样例 cn-watch-rules.vectors.json 由 packages/market/scripts/cn_watch_rules_reference.py
// （照 TSP e86be45 的 sector_monitor.py、monitor.py 另写的 Python 参考实现）跑出，这里逐轮对上：结论、触发的对象与实际值（逐位）。
// 重跑：在仓库根目录 `python3 packages/market/scripts/cn_watch_rules_reference.py`，再 `pnpm exec vp check --fix` 那个 JSON，再跑这个测试。
import { describe, expect, it } from 'vite-plus/test'
import { CN_WATCH_CODES, type CnWatchEvent } from './cn-watch'
import {
  builtinRules,
  createCnRulesEngine,
  draftOf,
  firstSealAmount,
  parseRuleDraft,
  tablesWanted,
  type CnRulesInput,
  type CnSealRule,
  type CnSectorRule,
  type CnSectorTarget,
  type CnStockRule,
  type CnWatchRule,
} from './cn-watch-rules'
import vectors from './cn-watch-rules.vectors.json'
import type { DatasetRow } from './wire/dataset'

const at = (iso: string) => Date.parse(`${iso}+08:00`)

const base = {
  name: 'r',
  enabled: true,
  builtin: null,
  tier: 'notice' as const,
  channels: [],
  createdAt: 0,
  updatedAt: 0,
}

type Poll = {
  at: string
  members?: Record<string, (number | null)[]>
  indices?: [string, number][]
  seals?: [string, string, string, number | null, number | null, number | null][]
}
type Expected = { at: string; state: string; hits: { subject: string; value: number }[] }
type Case = { name: string; rule: Record<string, unknown>; polls: Poll[]; expected: Expected[] }

/** 样例的一轮 → 引擎的输入：成分只给涨跌幅（null 是没有行情），封板盘口的首封写进事件。 */
function inputOf(poll: Poll): CnRulesInput {
  const members = new Map<string, DatasetRow[]>()
  for (const [key, changes] of Object.entries(poll.members ?? {}))
    members.set(
      key,
      changes.map((changePercent, index) => ({ symbol: `60000${index}.XSHG`, name: `成分${index}`, changePercent })),
    )
  return {
    now: at(poll.at),
    stockEvents: [],
    boards: null,
    members,
    indices: (poll.indices ?? []).map(([symbol, changePercent]) => ({ symbol, name: symbol, changePercent })),
    seals: (poll.seals ?? []).map(([symbol, side, status, qty, amount, first]) => ({
      symbol,
      name: symbol,
      side,
      status,
      qty,
      amount,
      limitPrice: 10,
      events: first === null ? null : JSON.stringify([[at(poll.at) - 3_600_000, 'seal', first, null]]),
    })),
  }
}

function ruleOf(raw: Record<string, unknown>): CnWatchRule {
  if (raw.kind === 'sector') return { ...base, ...(raw as Partial<CnSectorRule>) } as CnSectorRule
  return { ...base, scope: { type: 'all' }, excludeSt: false, excludeBj: false, ...raw } as unknown as CnSealRule
}

describe('A 股异动规则：金样例（照 TSP 的判定思路另写的参考实现）', () => {
  it.each(vectors.cases as Case[])('$name', (testCase) => {
    const engine = createCnRulesEngine()
    const rule = ruleOf(testCase.rule)
    testCase.polls.forEach((poll, index) => {
      const { hits, checks } = engine.evaluate([rule], inputOf(poll))
      const expected = testCase.expected[index]!
      expect(checks[rule.id]?.state, poll.at).toBe(expected.state)
      expect(
        hits.map((hit) => ({
          subject: hit.basis.kind === 'sector' ? hit.basis.snapshot.key : hit.subject,
          value: hit.basis.kind === 'stock' ? null : hit.basis.value,
        })),
        poll.at,
      ).toEqual(expected.hits.map((hit) => ({ subject: hit.subject, value: hit.value })))
    })
  })

  it('板块触发写依据：有效成分、总数、覆盖率跟参考实现一样', () => {
    const testCase = (vectors.cases as Case[]).find((item) => item.rule.id === 'r1')!
    const engine = createCnRulesEngine()
    const rule = ruleOf(testCase.rule)
    let fired: unknown = null
    for (const poll of testCase.polls) {
      const { hits } = engine.evaluate([rule], inputOf(poll))
      if (hits[0]?.basis.kind === 'sector') fired = hits[0].basis.snapshot
    }
    const want = testCase.expected.flatMap((item) => item.hits)[0] as unknown as Record<string, number>
    expect(fired).toMatchObject({ validCount: want.validCount, total: want.total, coverage: want.coverage })
  })
})

const event = (
  kind: CnWatchEvent['kind'],
  subject: string,
  time: string,
  changePercent = 10,
  name = '票',
): CnWatchEvent => ({
  kind,
  code: CN_WATCH_CODES[kind],
  key: `cn.${kind}:${subject}:${at(time)}`,
  subject,
  name,
  at: at(time),
  price: 10,
  changePercent,
})

const stockRule = (patch: Partial<CnStockRule>): CnStockRule => ({
  ...base,
  id: 's',
  kind: 'stock',
  events: ['limit_up'],
  rocketPercent: 5,
  divePercent: 5,
  scope: { type: 'all' },
  excludeSt: false,
  excludeBj: false,
  cooldownMinutes: 0,
  ...patch,
})

const input = (now: string, patch: Partial<CnRulesInput> = {}): CnRulesInput => ({
  now: at(now),
  stockEvents: [],
  boards: null,
  members: new Map(),
  indices: null,
  seals: null,
  ...patch,
})

describe('A 股异动规则：个股', () => {
  it('拉升 / 下跌按规则的阈值筛；剔除 ST、北交所；范围是指定标的时只认里面的', () => {
    const engine = createCnRulesEngine()
    const rule = stockRule({
      events: ['rocket', 'dive'],
      rocketPercent: 6,
      divePercent: 4,
      excludeSt: true,
      excludeBj: true,
      scope: { type: 'symbols', symbols: ['600001.XSHG', '600002.XSHG', '600003.XSHG', '830001.BJSE', '600004.XSHG'] },
    })
    const events = [
      event('rocket', '600001.XSHG', '10:00:00', 5.5),
      event('rocket', '600002.XSHG', '10:00:01', 7),
      event('dive', '600003.XSHG', '10:00:02', -4.5),
      event('rocket', '830001.BJSE', '10:00:03', 9),
      event('rocket', '600004.XSHG', '10:00:04', 9, '*ST 某某'),
      event('rocket', '600009.XSHG', '10:00:05', 9),
    ]
    const { hits, checks } = engine.evaluate([rule], input('2026-10-21T10:00:30', { stockEvents: events }))
    expect(hits.map((hit) => [hit.subject, hit.code])).toEqual([
      ['600002.XSHG', 'cn.rocket'],
      ['600003.XSHG', 'cn.dive'],
    ])
    expect(checks.s).toMatchObject({ state: 'fired', fired: 2 })
  })

  it('板块范围：只认板块成分里的；成分取不到不放宽成全市场，结论写取不到', () => {
    const engine = createCnRulesEngine()
    const rule = stockRule({ scope: { type: 'sector', boards: [{ kind: 'industry', code: 'BK1', name: '机器人' }] } })
    const events = [event('limit_up', '605990.XSHG', '10:15:00'), event('limit_up', '600519.XSHG', '10:15:01')]
    const members = new Map([['industry:BK1', [{ symbol: '605990.XSHG' }, { symbol: '300001.XSHE' }]]])
    const { hits } = engine.evaluate([rule], input('2026-10-21T10:15:30', { stockEvents: events, members }))
    expect(hits.map((hit) => hit.subject)).toEqual(['605990.XSHG'])
    const blind = engine.evaluate(
      [rule],
      input('2026-10-21T10:16:00', {
        stockEvents: [event('limit_up', '605990.XSHG', '10:15:50')],
        members: new Map([['industry:BK1', null]]),
      }),
    )
    expect(blind.hits).toEqual([])
    expect(blind.checks.s).toMatchObject({ state: 'nodata', missing: 'members' })
  })

  it('冷却键是（规则、品种、事件类型）：同一只再涨停在冷却里压下，换一只、换一类照报；结论写冷却到几点', () => {
    const engine = createCnRulesEngine()
    const rule = stockRule({ events: ['limit_up', 'limit_broken'], cooldownMinutes: 30 })
    engine.evaluate(
      [rule],
      input('2026-10-21T10:00:30', { stockEvents: [event('limit_up', '600001.XSHG', '10:00:00')] }),
    )
    const second = engine.evaluate(
      [rule],
      input('2026-10-21T10:10:30', {
        stockEvents: [
          event('limit_up', '600001.XSHG', '10:10:00'),
          event('limit_broken', '600001.XSHG', '10:10:01'),
          event('limit_up', '600002.XSHG', '10:10:02'),
        ],
      }),
    )
    expect(second.hits.map((hit) => [hit.subject, hit.code])).toEqual([
      ['600001.XSHG', 'cn.limit_broken'],
      ['600002.XSHG', 'cn.limit_up'],
    ])
    expect(second.checks.s).toMatchObject({ state: 'fired', fired: 2, suppressed: 1 })
    const third = engine.evaluate(
      [rule],
      input('2026-10-21T10:20:30', { stockEvents: [event('limit_up', '600001.XSHG', '10:20:00')] }),
    )
    expect(third.checks.s).toMatchObject({ state: 'cooldown', until: at('2026-10-21T10:30:30') })
  })

  it('cn.changes 取不到：结论是取不到数据；关着的规则是 disabled', () => {
    const engine = createCnRulesEngine()
    const off = stockRule({ id: 'off', enabled: false })
    const { checks } = engine.evaluate([stockRule({}), off], input('2026-10-21T10:00:30', { stockEvents: null }))
    expect(checks.s).toMatchObject({ state: 'nodata', missing: 'changes' })
    expect(checks.off?.state).toBe('disabled')
  })
})

describe('A 股异动规则：板块', () => {
  const sector = (patch: Partial<CnSectorRule>): CnSectorRule => ({
    ...base,
    id: 'b',
    kind: 'sector',
    targets: 'all',
    trigger: 'change',
    window: 5,
    direction: 'up',
    percent: 3,
    cooldownMinutes: 1440,
    ...patch,
  })
  const board = (code: string, changePercent: number, rising = 20, falling = 10): DatasetRow => ({
    code,
    name: `板块${code}`,
    changePercent,
    rising,
    falling,
    leader: '领涨股',
    leaderChangePercent: 10,
  })

  it('全部板块（内置的「板块异动」）：上游板块指数涨跌幅穿过 3% 报一次，当天不再报；涨跌家数不到 5 的不判', () => {
    const engine = createCnRulesEngine()
    const rule = sector({})
    engine.evaluate([rule], input('2026-10-21T09:35:00', { boards: [board('BK1', 2), board('BK2', 1, 2, 1)] }))
    const first = engine.evaluate(
      [rule],
      input('2026-10-21T10:00:00', { boards: [board('BK1', 3.2), board('BK2', 4, 2, 1)] }),
    )
    expect(first.hits.map((hit) => [hit.subject, hit.changePercent])).toEqual([['BK1', 3.2]])
    expect(first.checks.b?.thin).toMatchObject({ name: '板块BK2', validCount: 3, total: null, coverage: null })
    engine.evaluate([rule], input('2026-10-21T10:00:30', { boards: [board('BK1', 2)] }))
    expect(engine.evaluate([rule], input('2026-10-21T10:01:00', { boards: [board('BK1', 3.5)] })).checks.b?.state).toBe(
      'cooldown',
    )
  })

  it('集合竞价、午休、收盘后、周末不判（板块行情还是上一段的），结论是不在盘中', () => {
    const engine = createCnRulesEngine()
    for (const time of ['2026-10-21T09:20:00', '2026-10-21T12:00:00', '2026-10-21T15:05:00', '2026-10-24T10:00:00'])
      expect(engine.evaluate([sector({})], input(time, { boards: [board('BK1', 5)] })).checks.b?.state, time).toBe(
        'closed',
      )
  })

  it('两条规则同一轮命中同一个板块：事件身份一样（服务合成一条推送），冷却各算各的', () => {
    const engine = createCnRulesEngine()
    const a = sector({ id: 'a', cooldownMinutes: 0 })
    const b = sector({ id: 'b', cooldownMinutes: 30 })
    engine.evaluate([a, b], input('2026-10-21T10:00:00', { boards: [board('BK1', 2)] }))
    const first = engine.evaluate([a, b], input('2026-10-21T10:00:30', { boards: [board('BK1', 3.5)] }))
    expect(first.hits.map((hit) => hit.ruleId)).toEqual(['a', 'b'])
    expect(first.hits[0]!.event).toBe(first.hits[1]!.event)
    engine.evaluate([a, b], input('2026-10-21T10:01:00', { boards: [board('BK1', 2)] }))
    const again = engine.evaluate([a, b], input('2026-10-21T10:01:30', { boards: [board('BK1', 3.5)] }))
    expect(again.hits.map((hit) => hit.ruleId)).toEqual(['a'])
    expect(again.checks.b?.state).toBe('cooldown')
  })

  it('改了规则（forget）：上升沿从头来，下一轮只记基线', () => {
    const engine = createCnRulesEngine()
    const rule = sector({ cooldownMinutes: 0 })
    engine.evaluate([rule], input('2026-10-21T10:00:00', { boards: [board('BK1', 1)] }))
    engine.forget(rule.id)
    expect(engine.evaluate([rule], input('2026-10-21T10:00:30', { boards: [board('BK1', 4)] })).checks.b?.state).toBe(
      'waiting',
    )
  })

  it('离线最近的对象写在结论里（条件没到时告诉用户差多少）', () => {
    const engine = createCnRulesEngine()
    const rule = sector({ cooldownMinutes: 0 })
    engine.evaluate([rule], input('2026-10-21T10:00:00', { boards: [board('BK1', 1), board('BK2', 2.4)] }))
    const quiet = engine.evaluate(
      [rule],
      input('2026-10-21T10:00:30', { boards: [board('BK1', 1), board('BK2', 2.5)] }),
    )
    expect(quiet.checks.b).toMatchObject({ state: 'quiet', nearest: { name: '板块BK2', value: 2.5, threshold: 3 } })
  })
})

describe('A 股异动规则：封单', () => {
  it('两条封单规则同一轮命中同一只：事件身份一样，服务合成一条', () => {
    const engine = createCnRulesEngine()
    const rule = (id: string, threshold: number): CnSealRule => ({
      ...base,
      id,
      kind: 'seal',
      side: 'up',
      metric: 'amount',
      threshold,
      scope: { type: 'all' },
      excludeSt: false,
      excludeBj: false,
      cooldownMinutes: 10,
    })
    const seals = [{ symbol: '600001.XSHG', name: '甲', side: 'up', status: 'real', qty: 100_000, amount: 5_000_000 }]
    const { hits } = engine.evaluate([rule('x', 1000), rule('y', 800)], input('2026-10-21T10:00:00', { seals }))
    expect(hits.map((hit) => hit.ruleId)).toEqual(['x', 'y'])
    expect(hits[0]!.event).toBe(hits[1]!.event)
  })
})

describe('A 股异动规则：判断不了要写明为什么，不写条件未到', () => {
  const sealRule = (patch: Partial<CnSealRule> = {}): CnSealRule => ({
    ...base,
    id: 's',
    kind: 'seal',
    side: 'up',
    metric: 'amount',
    threshold: 1000,
    scope: { type: 'all' },
    excludeSt: false,
    excludeBj: false,
    cooldownMinutes: 1440,
    ...patch,
  })
  const row = (patch: DatasetRow = {}): DatasetRow => ({
    symbol: '600001.XSHG',
    name: '甲',
    side: 'up',
    status: 'real',
    qty: 10_000_000,
    amount: 100_000_000,
    ...patch,
  })
  const judge = (time: string, seals: DatasetRow[] | null, rule = sealRule(), engine = createCnRulesEngine()) =>
    engine.evaluate([rule], input(`2026-10-21T${time}`, { seals }))
  const trade = (time: string) => at(`2026-10-21T${time}`)

  it('没有盘口（no_depth、not_fetched、停牌）：结论是判断不了，带原因', () => {
    for (const reason of ['no_depth', 'not_fetched', 'suspended']) {
      const { checks } = judge('10:00:00', [row({ status: 'pending', reason, qty: null, amount: null })])
      expect(checks.s).toMatchObject({ state: 'blind', blind: { name: '甲', reason, count: 1, judged: 0 } })
    }
    const mixed = judge('10:00:00', [row(), row({ symbol: '600002.XSHG', status: 'pending', reason: 'no_depth' })])
    expect(mixed.checks.s).toMatchObject({ state: 'blind', blind: { count: 1, judged: 1 } })
  })

  it('盘口停住超过一分钟、收盘集合竞价：不拿旧数当正常，也不报', () => {
    const old = row({ depthAt: trade('10:00:00'), amount: 1_000_000 })
    const stale = judge('10:05:00', [old])
    expect(stale.hits).toEqual([])
    expect(stale.checks.s).toMatchObject({ state: 'blind', blind: { reason: 'stale', since: trade('10:00:00') } })
    const auction = judge('14:58:00', [row({ depthAt: trade('14:56:55'), amount: 1_000_000 })])
    expect(auction.hits).toEqual([])
    expect(auction.checks.s).toMatchObject({ state: 'blind', blind: { reason: 'auction' } })
  })

  it('整张表取不到：写数据停在什么时刻', () => {
    const engine = createCnRulesEngine()
    judge('10:00:00', [row({ depthAt: trade('09:59:55') })], sealRule(), engine)
    expect(judge('10:01:00', null, sealRule(), engine).checks.s).toMatchObject({
      state: 'nodata',
      missing: 'seals',
      since: trade('09:59:55'),
    })
  })

  it('排队量为 0：按 0 算、照报', () => {
    const { hits } = judge('10:00:00', [row({ status: 'fake', qty: 0, amount: 0 })])
    expect(hits.map((hit) => hit.basis)).toMatchObject([{ value: 0, qty: 0 }])
  })

  const sealedAt = (time: string, amount: number, extra: DatasetRow = {}) =>
    row({ events: JSON.stringify([[trade(time), 'seal', amount, null]]), firstSealedAt: trade('09:31:00'), ...extra })

  it('首封比例：没赶上首封写起算时刻；重启后接着用存下的首封量', () => {
    const ratio = sealRule({ metric: 'ratio', threshold: 50 })
    const late = judge('10:00:00', [sealedAt('09:59:00', 200_000_000, { amount: 150_000_000 })], ratio)
    expect(late.checks.s).toMatchObject({ state: 'quiet', nearest: { value: 75, since: trade('09:59:00') } })

    const before = createCnRulesEngine()
    judge('09:31:10', [sealedAt('09:31:05', 400_000_000, { amount: 400_000_000 })], ratio, before)
    const after = createCnRulesEngine()
    after.restore(JSON.parse(JSON.stringify(before.snapshot())))
    const { hits } = judge('10:00:00', [sealedAt('09:59:00', 200_000_000)], ratio, after)
    expect(hits.map((hit) => hit.basis)).toMatchObject([{ value: 25, first: 400_000_000, firstSeen: true }])

    const none = judge('10:00:00', [row()], ratio)
    expect(none.checks.s).toMatchObject({ state: 'blind', blind: { reason: 'no_first' } })
  })

  it('当天一次：重启后不再报', () => {
    const before = createCnRulesEngine()
    expect(judge('10:00:00', [row({ amount: 1_000_000 })], sealRule(), before).hits).toHaveLength(1)
    const after = createCnRulesEngine()
    after.restore(before.snapshot())
    const again = judge('10:30:00', [row({ amount: 1_000_000 })], sealRule(), after)
    expect(again.hits).toEqual([])
    expect(again.checks.s?.state).toBe('cooldown')
  })

  it('只改了成员：留下的票当天一次还算数，移出去的清掉；改阈值照旧重来', () => {
    const engine = createCnRulesEngine()
    const list = (...symbols: string[]) => sealRule({ scope: { type: 'watchlist', id: 'w', name: '持仓', symbols } })
    const seals = [row({ amount: 1_000_000 })]
    const one = list('600001.XSHG')
    const two = list('600001.XSHG', '600002.XSHG')
    expect(judge('10:00:00', seals, one, engine).hits).toHaveLength(1)
    engine.revise(one, two)
    expect(judge('10:01:00', seals, two, engine).hits).toEqual([])
    engine.revise(two, list('600002.XSHG'))
    engine.revise(list('600002.XSHG'), two)
    expect(judge('10:02:00', seals, two, engine).hits).toHaveLength(1)
    engine.revise(two, { ...two, threshold: 900 })
    expect(judge('10:03:00', seals, { ...two, threshold: 900 }, engine).hits).toHaveLength(1)
  })

  it('动量基线不够长、板块里有一个取不到、自选分组空了：都不写条件未到', () => {
    const engine = createCnRulesEngine()
    const sector: CnSectorRule = {
      ...base,
      id: 'm',
      kind: 'sector',
      targets: [{ kind: 'index', code: '000300.XSHG', name: '沪深300' }],
      trigger: 'momentum',
      window: 5,
      direction: 'up',
      percent: 1,
      cooldownMinutes: 60,
    }
    const indices = [{ symbol: '000300.XSHG', changePercent: 0.1 }]
    engine.evaluate([sector], input('2026-10-21T10:00:00', { indices }))
    expect(engine.evaluate([sector], input('2026-10-21T10:00:30', { indices })).checks.m).toMatchObject({
      state: 'waiting',
      window: 5,
    })
    const two: CnSectorRule = {
      ...sector,
      id: 't',
      trigger: 'change',
      targets: [...(sector.targets as CnSectorTarget[]), { kind: 'index', code: '399001.XSHE', name: '深成指' }],
    }
    engine.evaluate([two], input('2026-10-21T10:00:00', { indices }))
    expect(engine.evaluate([two], input('2026-10-21T10:00:30', { indices })).checks.t).toMatchObject({
      state: 'nodata',
      missing: 'indices',
    })
    const empty = sealRule({ scope: { type: 'watchlist', id: 'w', name: '空', symbols: [] } })
    expect(judge('10:00:00', [row()], empty).checks.s).toMatchObject({ state: 'nodata', missing: 'watchlist' })
  })
})

describe('A 股异动规则：首封额、要取的表、内置与校验', () => {
  it('首封额：事件里最早的 seal；没有时取走势里第一个不为 0 的', () => {
    expect(
      firstSealAmount({
        events: JSON.stringify([
          [3, 'drop', 5, 9],
          [2, 'seal', 9, null],
          [4, 'seal', 7, 5],
        ]),
      }),
    ).toBe(9)
    expect(
      firstSealAmount({
        events: '[]',
        trail: JSON.stringify([
          [1, 0],
          [2, 6],
          [3, 4],
        ]),
      }),
    ).toBe(6)
    expect(firstSealAmount({ events: 'not json' })).toBeNull()
  })

  it('只取开着的规则要的表：内置五条要 cn.changes 与 cn.boards，不要成分、指数、封板盘口', () => {
    const wanted = tablesWanted(builtinRules(0))
    expect(wanted).toEqual({ changes: true, boards: true, indices: false, seals: false, members: [] })
    const off = builtinRules(0).map((rule) => ({ ...rule, enabled: false }))
    expect(tablesWanted(off)).toEqual({ changes: false, boards: false, indices: false, seals: false, members: [] })
  })

  it('内置五条：涨停、炸板、回封、快速拉升 5%、板块 3% 当天一次；层级照原来', () => {
    expect(
      builtinRules(0).map((rule) => [
        rule.builtin,
        rule.tier,
        rule.kind === 'stock'
          ? rule.events.join()
          : rule.kind === 'sector'
            ? `${rule.targets === 'all' ? 'all' : rule.targets.length}:${rule.percent}`
            : '',
        rule.cooldownMinutes,
      ]),
    ).toEqual([
      ['limit_up', 'notice', 'limit_up', 0],
      ['limit_broken', 'notice', 'limit_broken', 0],
      ['resealed', 'notice', 'resealed', 0],
      ['rocket', 'record', 'rocket', 0],
      ['board', 'record', 'all:3', 1440],
    ])
    for (const rule of builtinRules(0)) {
      const { id: _id, builtin: _builtin, createdAt: _c, updatedAt: _u, ...draft } = rule
      expect(parseRuleDraft(draft).ok, rule.name).toBe(true)
    }
  })

  it('校验：新建的草稿合格；阈值越界、封单不冷却、板块超过 20 个、多余字段都拒，写明哪个字段', () => {
    for (const kind of ['stock', 'sector', 'seal'] as const) {
      const draft = draftOf(kind)
      const filled =
        draft.kind === 'sector' ? { ...draft, targets: [{ kind: 'industry', code: 'BK1', name: '机器人' }] } : draft
      expect(parseRuleDraft(filled).ok, kind).toBe(true)
    }
    const sector = { ...draftOf('sector'), targets: [{ kind: 'industry', code: 'BK1', name: '机器人' }] }
    expect(parseRuleDraft({ ...sector, percent: 25 })).toEqual({
      ok: false,
      problem: { field: 'percent', reason: 'range' },
    })
    expect(parseRuleDraft({ ...sector, targets: [] })).toMatchObject({ ok: false, problem: { field: 'targets' } })
    const many = Array.from({ length: 21 }, (_, index) => ({
      kind: 'industry',
      code: `BK${index}`,
      name: `板块${index}`,
    }))
    expect(parseRuleDraft({ ...sector, targets: many })).toEqual({
      ok: false,
      problem: { field: 'targets', reason: 'too_many' },
    })
    expect(parseRuleDraft({ ...draftOf('seal'), cooldownMinutes: 0 })).toEqual({
      ok: false,
      problem: { field: 'cooldownMinutes', reason: 'range' },
    })
    expect(parseRuleDraft({ ...draftOf('seal'), metric: 'ratio', threshold: 120 })).toMatchObject({ ok: false })
    expect(parseRuleDraft({ ...draftOf('stock'), cooldownMinutes: 7 })).toMatchObject({ ok: false })
    expect(parseRuleDraft({ ...draftOf('stock'), extra: 1 })).toMatchObject({ ok: false })
    expect(parseRuleDraft({ ...draftOf('stock'), scope: { type: 'symbols', symbols: ['abc'] } })).toMatchObject({
      ok: false,
    })
  })
})
