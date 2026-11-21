// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  ACTIVITIES,
  DEFAULT_PARAMS,
  SAFETY_CODES,
  USER_RULE_CODES,
  SESSIONS,
  bucketOf,
  createState,
  decide,
  logRow,
  nudge,
  observeInterrupt,
  observeOutcome,
  stepBudget,
  type AttentionContext,
  type AttentionEvent,
  type AttentionParams,
  type Channel,
} from './index.ts'

const T0 = Date.UTC(2026, 10, 21, 14)
const HOUR = 3_600_000

const event = (patch: Partial<AttentionEvent> = {}): AttentionEvent => ({
  code: 'market.note',
  tier: 'notice',
  subject: 'X.SIM',
  at: T0,
  exposure: 0.05,
  ...patch,
})
const ctx = (patch: Partial<AttentionContext> = {}): AttentionContext => ({
  session: 'intraday',
  activity: 'idle',
  now: T0,
  ...patch,
})
const fresh = (params: AttentionParams = DEFAULT_PARAMS) => createState(params)

describe('注意力路由的核心', () => {
  it('安全类在任何门槛价、任何先验、任何用户状态、任何时段下都打断', () => {
    // 门槛价与先验都推到极端：门槛 1e9，一键「少推」一千次。
    let state = fresh()
    for (const session of SESSIONS) state.lambda[session] = 1e9
    for (const code of SAFETY_CODES) for (let i = 0; i < 1000; i++) state = nudge(state, code, 'less')
    const quiet: AttentionParams = {
      ...DEFAULT_PARAMS,
      budgetPerHour: { pre: 0, open: 0, intraday: 0, close: 0, closed: 0 },
      baseCost: { interrupt: 1e6, badge: 0, digest: 0, log: 0 },
    }
    for (const code of SAFETY_CODES) {
      for (const session of SESSIONS) {
        for (const activity of ACTIVITIES) {
          const decision = decide(event({ code, tier: 'action' }), ctx({ session, activity }), state, quiet)
          expect(decision, `${code} ${session} ${activity}`).toMatchObject({ channel: 'interrupt', reason: 'safety' })
        }
      }
    }
  })

  it('断线与持仓、实例无关（敞口为 0）时不算安全类，照普通事件打分', () => {
    const state = fresh()
    const unrelated = decide(event({ code: 'link.down', tier: 'action', exposure: 0 }), ctx(), state, DEFAULT_PARAMS)
    const related = decide(event({ code: 'link.down', tier: 'action', exposure: 0.05 }), ctx(), state, DEFAULT_PARAMS)
    expect(unrelated.reason).not.toBe('safety')
    expect(related.reason).toBe('safety')
  })

  it('用户自己建的规则（价格告警、监控规则）：预算已超、用户离开、先验压到最低，照样打断，原因是 user', () => {
    let state = fresh()
    for (const session of SESSIONS) state.lambda[session] = 1e9
    for (const code of USER_RULE_CODES) for (let i = 0; i < 1000; i++) state = nudge(state, code, 'less')
    expect(USER_RULE_CODES).toEqual(['alert.price', 'alert.health'])
    for (const code of USER_RULE_CODES) {
      for (const activity of ACTIVITIES) {
        for (const exposure of [0, 0.05]) {
          const decision = decide(event({ code, tier: 'action', exposure }), ctx({ activity }), state, DEFAULT_PARAMS)
          expect(decision, `${code} ${activity}`).toMatchObject({ channel: 'interrupt', reason: 'user' })
        }
      }
    }
    // 别的码没有这个待遇：同样的状态下压得住。
    expect(decide(event({ code: 'market.note' }), ctx(), state, DEFAULT_PARAMS).channel).not.toBe('interrupt')
  })

  it('离开（away）时手机推送是主要渠道：值得打断的 notice 不会因为人不在而被压成汇总', () => {
    // 敞口约 2%（价值 6）的 notice：空闲时打断，离开时也得打断；离开的打断成本不高于空闲、可见率不低于窗口在后。
    const notice = event({ code: 'market.note', tier: 'notice', exposure: 0.0225 })
    expect(decide(notice, ctx({ activity: 'idle' }), fresh(), DEFAULT_PARAMS).channel).toBe('interrupt')
    expect(decide(notice, ctx({ activity: 'away' }), fresh(), DEFAULT_PARAMS).channel).toBe('interrupt')
    expect(DEFAULT_PARAMS.activityCost.away).toBeLessThanOrEqual(DEFAULT_PARAMS.activityCost.idle)
    expect(DEFAULT_PARAMS.visibility.interrupt.away).toBeGreaterThanOrEqual(
      DEFAULT_PARAMS.visibility.interrupt.background,
    )
  })

  it('急停已执行（estop.done）不是安全类：人自己按的，不参与必推', () => {
    expect(SAFETY_CODES).not.toContain('estop.done')
    const decision = decide(event({ code: 'estop.done', tier: 'notice', exposure: 1 }), ctx(), fresh(), DEFAULT_PARAMS)
    expect(decision.reason).not.toBe('safety')
  })

  it('一小时内打断超过预算：门槛价上升，同一条普通事件从打断落到角标或汇总', () => {
    const params = { ...DEFAULT_PARAMS, fatigue: 0 } // 疲劳项另算，这里只看对偶变量
    let state = fresh(params)
    const normal = event()
    expect(decide(normal, ctx(), state, params).channel).toBe('interrupt')

    // 盘中预算 6 次 / 小时，这一小时打了 30 次。
    const c = ctx({ now: T0 + HOUR })
    for (let i = 1; i <= 30; i++) state = observeInterrupt(state, ctx({ now: T0 + i * 60_000 }), T0 + i * 60_000)
    state = stepBudget(state, params, T0 + HOUR)

    expect(state.lambda[c.session]).toBeGreaterThan(0)
    const after = decide(normal, c, state, params)
    expect(['badge', 'digest']).toContain(after.channel)
    expect(after.reason).toBe('budget')
    // 同一份状态把门槛价清零，就又是打断：压下去的是门槛价，不是别的。
    expect(decide(normal, c, { ...state, lambda: { ...state.lambda, [c.session]: 0 } }, params).channel).toBe(
      'interrupt',
    )
  })

  it('预算按交易时段算：打断分散在不同用户状态，合起来超过预算，门槛价也升；换个状态不回零', () => {
    const params = { ...DEFAULT_PARAMS, fatigue: 0 }
    let state = fresh(params)
    // 盘中预算 6 次 / 小时：五种状态各打 6 次，每个状态单独看都没超，合起来 30 次。
    let i = 0
    for (const activity of ACTIVITIES) {
      for (let k = 0; k < 6; k++, i++) state = observeInterrupt(state, ctx({ activity }), T0 + (i + 1) * 60_000)
    }
    state = stepBudget(state, params, T0 + HOUR)
    expect(state.lambda.intraday).toBeGreaterThan(0)
    for (const activity of ACTIVITIES) {
      const decision = decide(event(), ctx({ activity, now: T0 + HOUR }), state, params)
      expect(decision.channel, activity).not.toBe('interrupt')
    }
    // 别的交易时段不受影响。
    expect(state.lambda.closed).toBe(0)
    expect(decide(event(), ctx({ session: 'closed', now: T0 + HOUR }), state, params).channel).toBe('interrupt')
  })

  it('安静下来门槛价落回去，不会一直压着；同一时刻重复更新不再变', () => {
    const params = { ...DEFAULT_PARAMS, fatigue: 0 }
    let state = fresh(params)
    for (let i = 1; i <= 30; i++) state = observeInterrupt(state, ctx({ now: T0 + i * 60_000 }), T0 + i * 60_000)
    state = stepBudget(state, params, T0 + HOUR)
    const raised = state.lambda[ctx().session] ?? 0
    expect(stepBudget(state, params, T0 + HOUR)).toEqual(state)
    // 再过两个小时没有打断：打断数是 0，每小时落 η·B。
    state = stepBudget(state, params, T0 + 2 * HOUR)
    state = stepBudget(state, params, T0 + 3 * HOUR)
    expect(state.lambda[ctx().session]).toBeLessThan(raised)
    expect(state.lambda[ctx().session]).toBeGreaterThanOrEqual(0)
  })

  it('敞口为 0 的普通事件，各渠道效用都低于同码、有敞口的（跟持仓有关才重要，靠账不靠学）', () => {
    const state = fresh()
    const unrelated = decide(event({ exposure: 0 }), ctx(), state, DEFAULT_PARAMS)
    const related = decide(event({ exposure: 0.05 }), ctx(), state, DEFAULT_PARAMS)
    for (const channel of ['interrupt', 'badge', 'digest'] as const) {
      expect(unrelated.utilities[channel], channel).toBeLessThan(related.utilities[channel])
    }
    expect(unrelated.value).toBeLessThan(related.value)
    expect(unrelated.reason).toBe('unrelated')
  })

  it('用户正在下单时，普通事件的打断效用低于空闲时', () => {
    const state = fresh()
    const small = event({ exposure: 0.02 }) // 敞口不大：空闲时值得打断，正在下单时不值得
    const ordering = decide(small, ctx({ activity: 'ordering' }), state, DEFAULT_PARAMS)
    const idle = decide(small, ctx({ activity: 'idle' }), state, DEFAULT_PARAMS)
    expect(ordering.utilities.interrupt).toBeLessThan(idle.utilities.interrupt)
    expect(idle.channel).toBe('interrupt')
    expect(ordering.channel).not.toBe('interrupt')
    expect(ordering.reason).toBe('busy')
  })

  it('半衰期短的事件，汇总的效用低于半衰期长的（等到汇总时已经不新鲜了）', () => {
    const params: AttentionParams = {
      ...DEFAULT_PARAMS,
      halfLifeMs: { 'x.fast': 15 * 60_000, 'x.slow': 3 * 24 * HOUR },
    }
    const state = fresh(params)
    const fast = decide(event({ code: 'x.fast' }), ctx(), state, params)
    const slow = decide(event({ code: 'x.slow' }), ctx(), state, params)
    expect(fast.utilities.digest).toBeLessThan(slow.utilities.digest)
    // 打断没有延迟，半衰期不影响它。
    expect(fast.utilities.interrupt).toBeCloseTo(slow.utilities.interrupt, 12)
  })

  it('一键「少推」后处理概率的后验均值下降，「多推」上升', () => {
    const state = fresh()
    const before = decide(event(), ctx(), state, DEFAULT_PARAMS).p
    const less = decide(event(), ctx(), nudge(state, 'market.note', 'less'), DEFAULT_PARAMS).p
    const more = decide(event(), ctx(), nudge(state, 'market.note', 'more'), DEFAULT_PARAMS).p
    expect(less).toBeLessThan(before)
    expect(more).toBeGreaterThan(before)
    // 只动这个事件码。
    expect(decide(event({ code: 'other' }), ctx(), nudge(state, 'market.note', 'less'), DEFAULT_PARAMS).p).toBe(before)
  })

  it('隐式反馈：处理了抬高概率，没处理压低，只动那个桶', () => {
    const state = fresh()
    const bucket = bucketOf(ctx())
    const before = decide(event(), ctx(), state, DEFAULT_PARAMS).p
    expect(decide(event(), ctx(), observeOutcome(state, 'market.note', bucket, 1), DEFAULT_PARAMS).p).toBeGreaterThan(
      before,
    )
    expect(decide(event(), ctx(), observeOutcome(state, 'market.note', bucket, 0), DEFAULT_PARAMS).p).toBeLessThan(
      before,
    )
    expect(
      decide(event(), ctx({ activity: 'active' }), observeOutcome(state, 'market.note', bucket, 1), DEFAULT_PARAMS).p,
    ).toBe(decide(event(), ctx({ activity: 'active' }), state, DEFAULT_PARAMS).p)
  })

  it('状态 JSON 往返不变，往返后的状态做同样的决定', () => {
    let state = fresh()
    state = observeInterrupt(state, ctx(), T0 + 1000)
    state = stepBudget(state, DEFAULT_PARAMS, T0 + 2000)
    state = nudge(state, 'market.note', 'less')
    state = observeOutcome(state, 'market.note', bucketOf(ctx()), 1)
    const revived = JSON.parse(JSON.stringify(state)) as typeof state
    expect(revived).toEqual(state)
    expect(decide(event(), ctx({ now: T0 + 3000 }), revived, DEFAULT_PARAMS)).toEqual(
      decide(event(), ctx({ now: T0 + 3000 }), state, DEFAULT_PARAMS),
    )
    // 更新不改传进来的那一份。
    const frozen = JSON.stringify(state)
    nudge(state, 'x', 'more')
    observeInterrupt(state, ctx(), T0 + 5000)
    stepBudget(state, DEFAULT_PARAMS, T0 + 5000)
    expect(JSON.stringify(state)).toBe(frozen)
  })

  it('决策日志行带渠道、原因、倾向分数，结果留空待补', () => {
    const e = event({ key: 'alert.price:a1' })
    const c = ctx()
    const decision = decide(e, c, fresh(), DEFAULT_PARAMS)
    const row = logRow(e, c, decision)
    expect(row).toMatchObject({
      at: c.now,
      code: 'market.note',
      key: 'alert.price:a1',
      bucket: 'intraday:idle',
      channel: decision.channel,
      reason: decision.reason,
      propensity: 1,
      outcome: null,
      latencyMs: null,
    })
    expect(JSON.parse(JSON.stringify(row))).toEqual(row)
    expect(Object.keys(row.utilities).sort()).toEqual(['badge', 'digest', 'interrupt', 'log'] satisfies Channel[])
  })

  it('脏敞口（NaN、负数、超过 1）不让打分出 NaN', () => {
    for (const exposure of [Number.NaN, -1, Infinity, 7]) {
      const decision = decide(event({ exposure }), ctx(), fresh(), DEFAULT_PARAMS)
      expect(Object.values(decision.utilities).every(Number.isFinite), String(exposure)).toBe(true)
    }
  })
})
