// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  addDecimal,
  applyBudgetChange,
  compareDecimal,
  confirmBudgetChange,
  createPnlMeter,
  instanceBudgetSchema,
  isLooseningBudget,
  settleBudget,
  stepDrawdown,
  subtractDecimal,
  type BudgetRecord,
  type InstanceBudget,
  type RelaxRules,
} from './engine-budget.ts'

const BUDGET: InstanceBudget = { maxPosition: '1', maxOrderNotional: '1000', drawdownStop: '100' }
const COOLDOWN = 24 * 3600_000
const TTL = 7 * COOLDOWN
// 这里的规则是测试用的替身；真入口用 execution 的 relaxWindow、relaxPhase（服务的测试里对着真的验）
const RULES: RelaxRules = {
  span: (now) => ({ confirmableAt: now + COOLDOWN, expiresAt: now + TTL }),
  phase: (span, now) => (span.expiresAt <= now ? 'expired' : now < span.confirmableAt ? 'cooling' : 'confirmable'),
}

describe('额度的形状', () => {
  it('三项都是正的十进制字符串，多一个键、负数、0、不是数都拒', () => {
    expect(instanceBudgetSchema.safeParse(BUDGET).success).toBe(true)
    expect(instanceBudgetSchema.safeParse({ ...BUDGET, extra: '1' }).success).toBe(false)
    expect(instanceBudgetSchema.safeParse({ ...BUDGET, maxPosition: '0' }).success).toBe(false)
    expect(instanceBudgetSchema.safeParse({ ...BUDGET, maxPosition: '0.0' }).success).toBe(false)
    expect(instanceBudgetSchema.safeParse({ ...BUDGET, drawdownStop: '-5' }).success).toBe(false)
    expect(instanceBudgetSchema.safeParse({ ...BUDGET, maxOrderNotional: '1e3' }).success).toBe(false)
    expect(instanceBudgetSchema.safeParse({ ...BUDGET, maxOrderNotional: 1000 }).success).toBe(false)
    expect(instanceBudgetSchema.safeParse({ maxPosition: '1' }).success).toBe(false)
  })
})

describe('十进制', () => {
  it('比较、加、减不经浮点', () => {
    expect(compareDecimal('0.1', '0.10')).toBe(0)
    expect(compareDecimal('-0.5', '0.1')).toBe(-1)
    expect(compareDecimal('10', '9.99')).toBe(1)
    expect(addDecimal('0.1', '0.2')).toBe('0.3')
    expect(subtractDecimal('1', '1.25')).toBe('-0.25')
    expect(subtractDecimal('-0.336105', '23.1')).toBe('-23.436105')
    expect(addDecimal('5', '-5')).toBe('0')
  })
})

describe('改额度（照 0021：收紧立刻生效，放宽冷却后再确认，过期作废）', () => {
  const none = { budget: null, pending: null }
  const loose = (record = { budget: BUDGET, pending: null } as BudgetRecord, at = 1000, extra = { maxPosition: '2' }) =>
    applyBudgetChange(record, { ...BUDGET, ...extra }, at, RULES)

  it('第一次设：立刻生效', () => {
    expect(applyBudgetChange(none, BUDGET, 1000, RULES)).toMatchObject({
      ok: true,
      effect: 'applied',
      record: { budget: BUDGET, pending: null },
    })
  })

  it('收紧（有降没升）立刻生效', () => {
    const result = applyBudgetChange({ budget: BUDGET, pending: null }, { ...BUDGET, drawdownStop: '50' }, 1000, RULES)
    expect(result).toMatchObject({ ok: true, effect: 'applied', record: { budget: { drawdownStop: '50' } } })
    expect(isLooseningBudget(BUDGET, { ...BUDGET, maxPosition: '0.5', maxOrderNotional: '500' })).toBe(false)
  })

  it('放宽（任何一项调高，哪怕别的项收紧了）进待生效：旧额度继续管用，到点也不自动换', () => {
    const mixed = { ...BUDGET, maxPosition: '2', drawdownStop: '50' }
    expect(isLooseningBudget(BUDGET, mixed)).toBe(true)
    const result = applyBudgetChange({ budget: BUDGET, pending: null }, mixed, 1000, RULES)
    expect(result).toMatchObject({
      ok: true,
      effect: 'pending',
      pending: { budget: mixed, confirmableAt: 1000 + COOLDOWN, expiresAt: 1000 + TTL },
    })
    if (!result.ok) throw new Error('unreachable')
    expect(result.record.budget).toEqual(BUDGET)
    expect(settleBudget(result.record, 1000 + COOLDOWN + 5, RULES)).toEqual(result.record)
  })

  it('确认：冷却没到拒；到点换上；过 7 天作废（连确认也不行）；没有待生效的拒', () => {
    const result = loose()
    if (!result.ok) throw new Error('unreachable')
    expect(confirmBudgetChange(result.record, 1000 + COOLDOWN - 1, RULES)).toMatchObject({
      ok: false,
      message: expect.stringContaining('cooldown'),
    })
    expect(confirmBudgetChange(result.record, 1000 + COOLDOWN, RULES)).toEqual({
      ok: true,
      record: { budget: { ...BUDGET, maxPosition: '2' }, pending: null },
    })
    expect(confirmBudgetChange(result.record, 1000 + TTL, RULES)).toMatchObject({
      ok: false,
      message: expect.stringContaining('expired'),
    })
    expect(settleBudget(result.record, 1000 + TTL, RULES)).toEqual({ budget: BUDGET, pending: null })
    expect(confirmBudgetChange({ budget: BUDGET, pending: null }, 5, RULES).ok).toBe(false)
  })

  it('收紧时待生效的放宽作废；再放宽一次，旧的作废、冷却重新计时；一样的不算改动', () => {
    const first = loose()
    if (!first.ok) throw new Error('unreachable')
    const tighten = applyBudgetChange(first.record, { ...BUDGET, maxPosition: '0.5' }, 2000, RULES)
    expect(tighten).toMatchObject({ ok: true, effect: 'applied', record: { pending: null } })
    const again = loose(first.record, 5000, { maxPosition: '3' })
    expect(again).toMatchObject({ ok: true, effect: 'pending', pending: { confirmableAt: 5000 + COOLDOWN } })
    expect(loose({ budget: BUDGET, pending: null }, 1, { maxPosition: '1.0' }).ok).toBe(false)
  })
})

describe('回撤', () => {
  it('高点减当前盈亏；创新高就抬高点；低于高点才有回撤', () => {
    let step = stepDrawdown(null, '0')
    expect(step.drawdown).toBe('0')
    step = stepDrawdown(step.track, '40')
    expect(step).toMatchObject({ track: { peak: '40' }, drawdown: '0' })
    step = stepDrawdown(step.track, '-80')
    expect(step).toMatchObject({ track: { peak: '40' }, drawdown: '120' })
    step = stepDrawdown(step.track, '10')
    expect(step.drawdown).toBe('30')
  })

  describe('实例的累计盈亏', () => {
    // 一张 1 个币，成交价 100，每笔手续费 1（按数量摊）。
    const instruments = [{ instrumentId: 'BTC', multiplier: '1', priceIncrement: '0.1' }]
    const position = (pnl: string | null, patch = {}) => ({
      strategyId: 'a',
      instrumentId: 'BTC',
      positionSide: 'LONG',
      quantity: '2',
      avgPxOpen: '100',
      realizedPnl: '-1',
      unrealizedPnl: pnl,
      tsOpened: 1,
      ...patch,
    })
    const fill = (tradeId: string, orderSide: string, patch = {}) => ({
      strategyId: 'a',
      instrumentId: 'BTC',
      tradeId,
      orderSide,
      lastQty: '2',
      lastPx: '100',
      commission: '1',
      tsEvent: Number(tradeId),
      ...patch,
    })
    type Frame = Parameters<ReturnType<typeof createPnlMeter>>[0]
    const measure = () => {
      const meter = createPnlMeter('a')
      return (positions: Frame['positions'], fills: Frame['fills'] = []) => meter({ instruments, positions, fills }).pnl
    }
    const open = fill('1', 'BUY')

    it('没平的仓位：名下各笔的已实现加浮动，别的实例不算', () => {
      const positions = [
        position('23.1', { realizedPnl: '-0.336105' }),
        position('-3', { instrumentId: 'ETH', realizedPnl: null }),
        position('100', { strategyId: 'b' }),
      ]
      expect(measure()(positions)).toBe('19.763895')
      expect(createPnlMeter('nobody')({ instruments, positions, fills: [] }).pnl).toBe('0')
    })

    it('平仓按成交价算，不按最后一帧：跳空和断线期间的亏损不漏；再开一笔接着加', () => {
      const meter = measure()
      const close = fill('2', 'SELL', { lastPx: '60' })
      expect(meter([position('-10')], [open])).toBe('-11')
      // 60 平掉 2 个：-80，加开平手续费 -2；最后一帧只写着 -10
      expect(meter([], [open, close])).toBe('-82')
      expect(meter([], [open, close])).toBe('-82')
      const again = fill('3', 'BUY', { lastPx: '60' })
      expect(meter([position('-4', { avgPxOpen: '60', tsOpened: 2 })], [open, close, again])).toBe('-87')
    })

    it('做空、合约乘数、浮动里没有的小数都按十进制算', () => {
      const meter = createPnlMeter('a')
      const swap = [{ instrumentId: 'BTC', multiplier: '0.01', priceIncrement: '0.1' }]
      const short = position('0', { positionSide: 'SHORT', quantity: '1.99', avgPxOpen: '50131.2', realizedPnl: '0' })
      meter({ instruments: swap, positions: [short], fills: [] })
      const cover = fill('2', 'BUY', { lastQty: '1.99', lastPx: '50231.3', commission: '0.5' })
      expect(meter({ instruments: swap, positions: [], fills: [cover] }).pnl).toBe('-2.49199')
    })

    it('开平都落在两帧之间：整笔照算，两边手续费都减', () => {
      const meter = measure()
      expect(meter([])).toBe('0')
      const round = [open, fill('2', 'SELL', { lastPx: '90' })]
      expect(meter([], round)).toBe('-22')
      // 接着又是一整笔，外加一笔还开着的
      const more = [...round, fill('3', 'SELL'), fill('4', 'BUY', { lastPx: '105' }), fill('5', 'BUY')]
      expect(meter([position('-3', { tsOpened: 5 })], more)).toBe('-38')
    })

    it('分几笔平：平够数量才算平掉，一点反向成交不当全平，也不重复算', () => {
      const meter = measure()
      meter([position('0')], [open])
      const some = [open, fill('2', 'SELL', { lastQty: '0.5', lastPx: '80', commission: '0.25' })]
      // 帧里仓位先没了，成交只到了 0.5：平掉的 0.5 按价算（-10 - 0.25），剩下的留着
      expect(meter([], some)).toBe('-11.25')
      const rest = [...some, fill('3', 'SELL', { lastQty: '1.5', lastPx: '80', commission: '0.75' })]
      expect(meter([], rest)).toBe('-42')
      expect(meter([], rest)).toBe('-42')
    })

    it('一帧之内反手：旧仓结掉，反手开仓那笔的手续费在新仓里，不重复减', () => {
      const meter = measure()
      meter([position('-10')], [open])
      const flipped = [open, fill('2', 'SELL', { lastPx: '95' }), fill('3', 'SELL', { lastPx: '95' })]
      const short = position('0', { positionSide: 'SHORT', avgPxOpen: '95', tsOpened: 3 })
      expect(meter([short], flipped)).toBe('-13')
    })

    it('加仓后均价除不尽，算出来的盈亏不拖一串小数尾巴', () => {
      const meter = measure()
      meter([])
      const fills = [
        fill('1', 'BUY', { lastQty: '1', lastPx: '100', commission: null }),
        fill('2', 'BUY', { lastQty: '2', lastPx: '100.01', commission: null }),
        fill('3', 'SELL', { lastQty: '3', lastPx: '100', commission: null }),
      ]
      expect(meter([], fills)).toBe('-0.02')
    })

    it('一笔成交先平后反手：手续费按数量分，平仓只摊自己那份', () => {
      const meter = measure()
      meter([position('0')], [open])
      const flip = fill('2', 'SELL', { lastQty: '8', commission: '4' })
      // 平 2 个摊 1，开空 6 个摊 3：后者已经在新仓的已实现里
      const short = position('0', { positionSide: 'SHORT', quantity: '6', realizedPnl: '-3', tsOpened: 2 })
      expect(meter([short], [open, flip])).toBe('-5')
    })

    describe('有仓位没有浮动盈亏', () => {
      const eth = (pnl: string) => position(pnl, { instrumentId: 'ETH', realizedPnl: '0' })
      const meterOf = () => {
        const meter = createPnlMeter('a')
        return (positions: Frame['positions'], fills: Frame['fills'] = [], overdue = false) =>
          meter({ instruments, positions, fills }, overdue)
      }

      it('没见过数的先按 0 算，别的仓位照常量，并报出缺哪个品种', () => {
        const meter = meterOf()
        expect(meter([position(null), eth('0')], [open])).toEqual({ pnl: '-1', unpriced: ['BTC'] })
        expect(meter([position(null), eth('-5000')], [open])).toEqual({ pnl: '-5001', unpriced: ['BTC'] })
      })

      it('见过数的沿用上一次的，引擎重启换了开仓时刻也一样：浮盈 120 不会一下变成 0', () => {
        const meter = meterOf()
        expect(meter([position('120', { avgPxOpen: '100.04' })], [open])).toEqual({ pnl: '119', unpriced: [] })
        const restarted = position(null, { avgPxOpen: '100', tsOpened: 9 })
        expect(meter([restarted], [open])).toEqual({ pnl: '119', unpriced: ['BTC'] })
        expect(meter([{ ...restarted, unrealizedPnl: '90' }], [open])).toEqual({ pnl: '89', unpriced: [] })
      })

      it('第一帧就没数的旧仓位：头一个数当起点，不把以前的亏损算进来；等过头了就全算', () => {
        const meter = meterOf()
        expect(meter([position(null)], [open]).pnl).toBe('-1')
        expect(meter([position('-300')], [open]).pnl).toBe('-1')
        expect(meter([position('-350')], [open]).pnl).toBe('-51')
        const late = meterOf()
        late([position(null)], [open])
        late([position(null)], [open], true)
        expect(late([position('-300')], [open]).pnl).toBe('-301')
      })

      it('量的时候新开的仓位：有数以后从开仓价起全算', () => {
        const meter = meterOf()
        meter([])
        expect(meter([position(null)], [open]).pnl).toBe('-1')
        expect(meter([position('-300')], [open]).pnl).toBe('-301')
      })
    })

    it('晚到的旧成交（早于开仓时刻）不当成平仓', () => {
      const meter = measure()
      const later = { tsOpened: 5 }
      const opened = fill('5', 'BUY')
      expect(meter([position('-50', later)], [opened])).toBe('-51')
      const old = fill('2', 'SELL', { lastPx: '120' })
      expect(meter([], [old, opened])).toBe('-51')
      expect(meter([], [old, opened, fill('6', 'SELL', { lastPx: '75' })])).toBe('-52')
    })

    it('空仓时补来的旧成交（早于已见过的最晚一笔）不算；同一刻的和更晚的照算', () => {
      const meter = measure()
      const last = fill('8', 'SELL')
      expect(meter([], [last])).toBe('0')
      const old = [fill('3', 'BUY', { lastPx: '110' }), fill('4', 'SELL', { lastPx: '50' })]
      expect(meter([], [...old, last])).toBe('0')
      const same = [fill('9', 'BUY', { tsEvent: 8 }), fill('10', 'SELL', { lastPx: '90' })]
      expect(meter([], [...old, last, ...same])).toBe('-22')
    })

    describe('成交比持仓快照晚到', () => {
      const cheap = (id: string, lastPx: string) => fill(id, 'SELL', { lastPx, lastQty: '1', commission: '0' })
      const reduced = position('-10', { quantity: '1', realizedPnl: '-10' })
      const start = () => {
        const meter = measure()
        meter([position('0', { realizedPnl: '0' })])
        expect(meter([reduced])).toBe('-20')
        return meter
      }

      it('减仓和最后的平仓一起补来：减仓不重复减', () => {
        const meter = start()
        const fills = [cheap('2', '90'), cheap('3', '70')]
        expect(meter([], fills)).toBe('-40')
        expect(
          meter([position('0', { quantity: '1', realizedPnl: '0', tsOpened: 4 })], [...fills, fill('4', 'BUY')]),
        ).toBe('-40')
      })

      it('每一帧的成交都晚一帧：减仓和平仓各补各的', () => {
        const meter = start()
        expect(meter([], [cheap('2', '90')])).toBe('-20')
        expect(meter([], [cheap('2', '90'), cheap('3', '70')])).toBe('-40')
      })

      it('隔几帧才补来也一样', () => {
        const meter = start()
        for (let i = 0; i < 3; i += 1) expect(meter([reduced])).toBe('-20')
        expect(meter([], [cheap('2', '90'), cheap('3', '70')])).toBe('-40')
      })

      it('减仓那笔一直没来：平仓照快照剩下的数量结，不当成迟到的减仓', () => {
        const meter = start()
        expect(meter([], [cheap('3', '70')])).toBe('-40')
      })
    })

    it('成交按时间走，不按帧里的先后', () => {
      const meter = measure()
      meter([])
      const round = [fill('3', 'SELL', { lastPx: '80', lastQty: '1' }), fill('2', 'BUY', { lastPx: '90' }), open]
      // 100 买 2、90 买 2（均价 95）、80 卖 1：-15，手续费 -3
      expect(meter([], round)).toBe('-18')
    })

    it('引擎没报合约乘数：平仓退回最后一帧的浮动，手续费照减', () => {
      const meter = createPnlMeter('a')
      meter({ instruments: [], positions: [position('-10')], fills: [open] })
      const close = fill('2', 'SELL', { lastPx: '60' })
      expect(meter({ instruments: [], positions: [], fills: [open, close] }).pnl).toBe('-12')
    })

    it('引擎重启：恢复前仓位空一会儿、恢复后换了开仓时刻，同一个仓位不算两遍', () => {
      const meter = measure()
      meter([position('-10')], [open])
      expect(meter([])).toBe('-11')
      expect(meter([position('-12')], [open])).toBe('-13')
      expect(meter([position('-12', { tsOpened: 9 })], [open])).toBe('-13')
    })

    it.each([
      ['最小价位 0.1', [{ instrumentId: 'BTC', multiplier: '1', priceIncrement: '0.1' }], '67000.1333', '67000.1'],
      ['没有价位信息，按万分之一', [], '67000.1333', '67001'],
    ])('引擎重启后均价差个尾数，还是同一个仓位，连着重启也不累加（%s）', (_name, specs, before, after) => {
      const meter = createPnlMeter('a')
      const at = (avgPxOpen: string, tsOpened: number) =>
        meter({
          instruments: specs,
          positions: [position('-58', { avgPxOpen, tsOpened })],
          fills: [fill('1', 'BUY', { lastPx: before })],
        }).pnl
      expect(at(before, 1)).toBe('-59')
      for (const restart of [2, 3, 4]) expect(at(restart % 2 ? before : after, restart)).toBe('-59')
    })

    it('部分平仓亏过以后引擎重启，已实现盈亏从 0 重新记：那笔亏损还在，再重启也只算一次', () => {
      const meter = createPnlMeter('a')
      const at = (realizedPnl: string, tsOpened: number) =>
        meter({ instruments, positions: [position('0', { realizedPnl, tsOpened })], fills: [open] }).pnl
      expect(at('-80', 1)).toBe('-80')
      for (const restart of [2, 3, 4]) expect(at('0', restart)).toBe('-80')
    })

    it('均价差得比一个价位多：不是同一个仓位，原来的亏损留着', () => {
      const meter = createPnlMeter('a')
      const specs = [{ instrumentId: 'BTC', multiplier: '1', priceIncrement: '0.1' }]
      meter({ instruments: specs, positions: [position('-58')], fills: [open] })
      const next = position('0', { avgPxOpen: '100.2', tsOpened: 2 })
      expect(meter({ instruments: specs, positions: [next], fills: [open] }).pnl).toBe('-60')
    })

    describe('成交丢了，对不上帧里的仓位：原来的亏损留着，盈利不算（偏向多停）', () => {
      const next = { avgPxOpen: '60', tsOpened: 5, realizedPnl: '-1' }
      it.each([
        ['平仓那笔丢了，又同向开了新仓', [open, fill('3', 'BUY', { lastPx: '60' })]],
        ['平仓和开仓的成交都丢了', [open]],
        ['平仓只收到一部分', [open, fill('2', 'SELL', { lastQty: '0.5', lastPx: '60' })]],
      ])('%s', (_name, fills) => {
        const meter = measure()
        expect(meter([position('-50')], [open])).toBe('-51')
        expect(meter([position('0', next)], fills)).toBe('-52')
        expect(meter([position('0', next)], fills)).toBe('-52')
      })

      it('原来是赚的：不拿它抵后面的亏损', () => {
        const meter = measure()
        expect(meter([position('50')], [open])).toBe('49')
        expect(meter([position('0', next)], [open])).toBe('-1')
      })

      it('还是同一个仓位（开仓时刻没变），只丢了减仓的成交：以帧里的数为准', () => {
        const meter = measure()
        meter([position('-50')], [open])
        expect(meter([position('-25', { quantity: '1', realizedPnl: '-27' })], [open])).toBe('-52')
      })
    })
  })
})
