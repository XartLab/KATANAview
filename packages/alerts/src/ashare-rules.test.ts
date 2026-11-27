// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 移植自 TSP（shy3130/tick-stock-panel，MIT，commit e9dd27d）backend/tests 的 test_volume_delta_monitor.py（归一化与校验）、
// test_date_rule.py（窗口与校验）、test_monitor_group_scope.py（分组范围校验）、test_sector_monitor.py（板块校验）；Python 译成 TypeScript，
// 字段改成驼峰，错误由抛 ValueError 改成返回问题描述。MIT 全文见 ashare-rules.ts 的文件头。
import { describe, expect, it } from 'vite-plus/test'
import { dateRuleInWindow, daysUntil, decodeAshareRules, isIsoDate, readAshareRule } from './index.ts'

const stamp = { id: 'r1', createdAt: 1000, armedAt: 2000 }
const read = (input: Record<string, unknown>) => readAshareRule(input, stamp)
const ok = (input: Record<string, unknown>) => {
  const result = read(input)
  if (!('rule' in result)) throw new Error(`应该合格：${result.problem.id}`)
  return result.rule
}
const problem = (input: Record<string, unknown>) => {
  const result = read(input)
  if (!('problem' in result)) throw new Error('应该不合格')
  return result.problem.id
}

const price = {
  name: '涨停',
  type: 'price',
  scope: 'symbols',
  symbols: ['600519'],
  conditions: [{ field: 'limitUp', op: 'truth' }],
}

describe('规则的默认值', () => {
  it('放量规则：默认全市场、冷却 5 分钟、按手数、基础过滤有默认（TSP test_validate_and_normalize_defaults）', () => {
    const rule = ok({ name: '放量', type: 'volume_delta' })
    expect(rule.thresholdVolume).toBe(9000)
    expect(rule.scope).toBe('all')
    expect(rule.cooldownSeconds).toBe(300)
    expect(rule.metric).toBe('volume')
    expect(rule.basicFilter.priceMin).toBe(3)
    expect(rule.basicFilter.excludeSt).toBe(true)
    const own = ok({ name: '放量', type: 'volume_delta', basicFilter: { priceMin: 1, excludeSt: false } })
    expect(own.basicFilter.priceMin).toBe(1)
    expect(own.basicFilter.excludeSt).toBe(false)
    // 没覆盖的项保留默认
    expect(own.basicFilter.priceMax).toBe(300)
  })

  it('别的规则：默认指定标的、冷却 1 小时、普通级别；时间戳由调用方给', () => {
    const rule = ok(price)
    expect(rule.cooldownSeconds).toBe(3600)
    expect(rule.severity).toBe('info')
    expect(rule.enabled).toBe(true)
    expect([rule.createdAt, rule.armedAt]).toEqual([1000, 2000])
    expect(rule.to).toBeUndefined()
  })

  it('盘中异动不写范围：默认全市场，写了指定标的照写（TSP normalize 的 abnormal 默认范围）', () => {
    const rule = ok({ name: '异动', type: 'abnormal', events: ['limit_up_seal'] })
    expect(rule.scope).toBe('all')
    const own = ok({ name: '异动', type: 'abnormal', events: ['limit_up_seal'], scope: 'symbols', symbols: ['600519'] })
    expect(own.scope).toBe('symbols')
  })

  it('板块规则的范围不看，一律全市场；日期规则的冷却固定一天', () => {
    const sector = ok({ name: '板块', type: 'sector', scope: 'symbols', targets: [{ code: 'new_x', name: '某板块' }] })
    expect(sector.scope).toBe('all')
    const date = ok({ name: '到期', type: 'date', symbols: ['600519'], remindDate: '2026-09-01', cooldownSeconds: 5 })
    expect(date.cooldownSeconds).toBe(86_400)
  })
})

describe('规则的校验', () => {
  it('放量：线至少 1、口径看对应的线、基础过滤只认正数或空、不认识的键不收', () => {
    expect(ok({ name: 'n', type: 'volume_delta', thresholdVolume: 1 }).thresholdVolume).toBe(1)
    expect(problem({ name: 'n', type: 'volume_delta', thresholdVolume: 0 })).toBe('alerts.ashare.badVolumeLots')
    expect(problem({ name: 'n', type: 'volume_delta', metric: 'amount', thresholdAmount: 0 })).toBe(
      'alerts.ashare.badVolumeAmount',
    )
    expect(problem({ name: 'n', type: 'volume_delta', basicFilter: { priceMin: -1 } })).toBe('alerts.ashare.badFilter')
    expect(problem({ name: 'n', type: 'volume_delta', basicFilter: { unknownField: 1 } })).toBe(
      'alerts.ashare.badFilter',
    )
    expect(ok({ name: 'n', type: 'volume_delta', basicFilter: { priceMin: null } }).basicFilter.priceMin).toBeNull()
  })

  it('名字、类型、范围、条件', () => {
    expect(problem({ ...price, name: '  ' })).toBe('alerts.ashare.noName')
    expect(problem({ ...price, type: 'strategy' })).toBe('alerts.ashare.badType')
    expect(problem({ ...price, symbols: [] })).toBe('alerts.ashare.noSymbols')
    expect(problem({ ...price, conditions: [] })).toBe('alerts.ashare.noConditions')
    expect(problem({ ...price, conditions: [{ field: 'nope', op: '>', value: 1 }] })).toBe('alerts.ashare.badCondition')
    expect(problem({ ...price, conditions: [{ field: 'last', op: '>' }] })).toBe('alerts.ashare.badCondition')
    expect(
      problem({ ...price, conditions: Array.from({ length: 9 }, () => ({ field: 'limitUp', op: 'truth' })) }),
    ).toBe('alerts.ashare.tooManyConditions')
    expect(problem({ ...price, cooldownSeconds: -1 })).toBe('alerts.ashare.badCooldown')
    expect(problem({ ...price, cooldownSeconds: 1.5 })).toBe('alerts.ashare.badCooldown')
    expect(problem({ ...price, severity: 'fatal' })).toBe('alerts.ashare.badSeverity')
  })

  it('自选分组范围：要有分组；成员是页面同步的，规则里只留 id 和名字（TSP test_group_scope_validation、normalize）', () => {
    expect(problem({ ...price, scope: 'watchlist_group' })).toBe('alerts.ashare.noGroup')
    const rule = ok({
      ...price,
      scope: 'watchlist_group',
      group: { id: 'g1', name: '核心', extra: 1 },
      symbols: ['600519', '600519', '000001'],
    })
    expect(rule.group).toEqual({ id: 'g1', name: '核心' })
    expect(rule.symbols).toEqual(['600519', '000001'])
    // 空分组是合法的规则（成员以后会加），判定时不盯任何票
    expect(ok({ ...price, scope: 'watchlist_group', group: { id: 'g1', name: '核心' }, symbols: [] }).symbols).toEqual(
      [],
    )
  })

  it('板块范围：要有板块（TSP 没做完，这里做出来了）', () => {
    expect(problem({ ...price, scope: 'sector' })).toBe('alerts.ashare.noBoard')
    expect(ok({ ...price, scope: 'sector', board: { code: 'new_ljyp', name: '连接' } }).board).toEqual({
      code: 'new_ljyp',
      name: '连接',
    })
  })

  it('板块监控：至少一个板块、最多 20 个、线在 0 到 20 之间、方向只能涨跌、异动的窗口只认 5 档（TSP test_sector_monitor 的校验）', () => {
    const targets = [{ code: 'a', name: 'A' }]
    const base = { name: '板块', type: 'sector', targets }
    expect(problem({ ...base, targets: [] })).toBe('alerts.ashare.noTargets')
    expect(
      problem({ ...base, targets: Array.from({ length: 21 }, (_, index) => ({ code: `c${index}`, name: 'x' })) }),
    ).toBe('alerts.ashare.tooManyTargets')
    expect(problem({ ...base, thresholdPct: 0 })).toBe('alerts.ashare.badSectorThreshold')
    expect(problem({ ...base, thresholdPct: 21 })).toBe('alerts.ashare.badSectorThreshold')
    expect(problem({ ...base, direction: 'both' })).toBe('alerts.ashare.directionUpDown')
    expect(problem({ ...base, sectorTrigger: 'momentum', windowMinutes: 7 })).toBe('alerts.ashare.badSectorWindow')
    expect(ok({ ...base, sectorTrigger: 'momentum', windowMinutes: 15, thresholdPct: 20 }).windowMinutes).toBe(15)
  })

  it('异动：至少选一类，类型要认识；封单额的线不能是负数', () => {
    expect(problem({ name: 'n', type: 'abnormal', symbols: ['600519'] })).toBe('alerts.ashare.noEvents')
    expect(problem({ name: 'n', type: 'abnormal', symbols: ['600519'], events: ['bogus'] })).toBe(
      'alerts.ashare.badEvent',
    )
    expect(
      ok({ name: 'n', type: 'abnormal', symbols: ['600519'], events: ['limit_up_seal', 'resealed', 'resealed'] })
        .events,
    ).toEqual(['limit_up_seal', 'resealed'])
    expect(problem({ name: 'n', type: 'ladder', symbols: ['600519'], threshold: -1 })).toBe(
      'alerts.ashare.badSealThreshold',
    )
    expect(problem({ name: 'n', type: 'ladder', symbols: ['600519'], direction: 'both' })).toBe(
      'alerts.ashare.directionUpDown',
    )
  })

  it('推送渠道：不写是全部，写了是这几个，空数组是一个都不推', () => {
    expect(ok({ ...price, to: ['a', 'b', 'a'] }).to).toEqual(['a', 'b'])
    expect(ok({ ...price, to: [] }).to).toEqual([])
    expect(problem({ ...price, to: [1] })).toBe('alerts.ashare.badChannels')
    expect(problem({ ...price, to: Array.from({ length: 11 }, (_, index) => `c${index}`) })).toBe(
      'alerts.ashare.tooManyChannels',
    )
  })

  it('消息太长不收', () => {
    expect(problem({ ...price, message: 'x'.repeat(501) })).toBe('alerts.ashare.messageTooLong')
  })

  it('每条问题都带中文源文', () => {
    const result = read({ ...price, name: '' })
    expect('problem' in result && result.problem.message).toMatch(/\p{Script=Han}/u)
  })
})

describe('日期提醒', () => {
  it('窗口：提醒日前 N 天到提醒日当天，含两端（TSP test_window_pure_unit_cases）', () => {
    expect(dateRuleInWindow('2026-08-30', 3, '2026-08-28')).toBe(true)
    expect(dateRuleInWindow('2026-08-30', 3, '2026-08-27')).toBe(true)
    expect(dateRuleInWindow('2026-08-30', 3, '2026-08-26')).toBe(false)
    expect(dateRuleInWindow('2026-08-30', 3, '2026-08-30')).toBe(true)
    expect(dateRuleInWindow('2026-08-30', 3, '2026-08-31')).toBe(false)
    expect(dateRuleInWindow('2026-08-30', 0, '2026-08-30')).toBe(true)
    expect(dateRuleInWindow('2026-08-30', 0, '2026-08-29')).toBe(false)
    expect(dateRuleInWindow('not-a-date', 3, '2026-08-28')).toBe(false)
    expect(dateRuleInWindow('2026-08-30', Number.NaN, '2026-08-30')).toBe(true)
    expect(daysUntil('2026-08-30', '2026-08-28')).toBe(2)
    expect(daysUntil('2026-08-30', '2026-09-01')).toBe(-2)
    expect(daysUntil('x', '2026-09-01')).toBeNull()
  })

  it('跨月跨年按自然日算，假日期不收', () => {
    expect(dateRuleInWindow('2027-01-02', 3, '2026-12-30')).toBe(true)
    expect(isIsoDate('2026-02-30')).toBe(false)
    expect(isIsoDate('2026/09/01')).toBe(false)
    expect(isIsoDate('2026-09-01')).toBe(true)
  })

  it('校验：日期必填且写成 YYYY-MM-DD、提前天数不小于 0、要锚定标的（TSP test_validate_and_normalize_date）', () => {
    const valid = { name: 'n', type: 'date', symbols: ['600519'], remindDate: '2026-09-01', leadDays: 2 }
    expect(ok(valid).conditions).toEqual([])
    expect(problem({ ...valid, symbols: [] })).toBe('alerts.ashare.noSymbols')
    expect(problem({ ...valid, remindDate: null })).toBe('alerts.ashare.badRemindDate')
    expect(problem({ ...valid, remindDate: '2026/09/01' })).toBe('alerts.ashare.badRemindDate')
    expect(problem({ ...valid, leadDays: -1 })).toBe('alerts.ashare.badLeadDays')
    expect(problem({ ...valid, leadDays: 1.5 })).toBe('alerts.ashare.badLeadDays')
  })
})

describe('存档', () => {
  it('读存档：读得出的留下，读不出的丢掉；没写 armedAt 的从建的时候算', () => {
    const rules = decodeAshareRules([
      { ...price, id: 'a', createdAt: 5 },
      { ...price, id: '' },
      { ...price, id: 'b', name: '' },
      'junk',
    ])
    expect(rules.map((rule) => rule.id)).toEqual(['a'])
    expect(rules[0]!.armedAt).toBe(5)
    expect(decodeAshareRules('nope')).toEqual([])
  })
})
