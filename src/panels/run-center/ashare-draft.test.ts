// SPDX-License-Identifier: AGPL-3.0-only
import { readAshareRule } from '@katanaview/alerts'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { Watchlist } from '../kit/watchlists'
import { describeAshare, emptyAshareForm, formOf, membersOf, refOf, requestOf, type AshareForm } from './ashare-draft'

beforeAll(() => activateLocale('zh-CN'))

const list: Watchlist = {
  id: 'w1',
  name: '核心',
  sort: null,
  items: [
    { type: 'section', id: 's', name: '分组', collapsed: false },
    { type: 'symbol', ref: '600519.XSHG' },
    { type: 'symbol', ref: '000001.XSHE' },
    { type: 'symbol', ref: '600519.XSHG' },
  ],
}
const stamp = { id: 'r1', createdAt: 1, armedAt: 1 }
/** 表单交上去的字段，服务那边的校验也得过。 */
const accepted = (form: AshareForm) => {
  const request = requestOf(form, [list])
  if (!request.ok) throw new Error(request.problem)
  const read = readAshareRule(request.body, stamp)
  if (!('rule' in read)) throw new Error(read.problem.id)
  return read.rule
}

describe('代码补交易所', () => {
  it('6 位纯数字：6、9 开头上海，0、3 开头深圳，4、8 开头北京；带场所的原样', () => {
    expect(refOf('600519')).toBe('600519.XSHG')
    expect(refOf('900901')).toBe('900901.XSHG')
    expect(refOf('000001')).toBe('000001.XSHE')
    expect(refOf('300750')).toBe('300750.XSHE')
    expect(refOf('830799')).toBe('830799.BJSE')
    expect(refOf('600519.xshg')).toBe('600519.XSHG')
    expect(refOf('AAPL')).toBe('AAPL')
  })

  it('自选列表的成员：只要品种，去重，保持次序', () => {
    expect(membersOf(list)).toEqual(['600519.XSHG', '000001.XSHE'])
    expect(membersOf(undefined)).toEqual([])
  })
})

describe('表单交给服务的字段', () => {
  it('板块内任一只涨停：范围是板块，条件是在涨停池；名字、级别、渠道带上', () => {
    const rule = accepted({
      ...emptyAshareForm(),
      name: '板块内任一只涨停',
      scope: 'sector',
      board: '半导体',
      severity: 'critical',
      to: ['d1'],
    })
    expect(rule).toMatchObject({
      scope: 'sector',
      board: { code: '半导体', name: '半导体' },
      conditions: [{ field: 'limitUp', op: 'truth' }],
      severity: 'critical',
      to: ['d1'],
      cooldownSeconds: 3600,
    })
  })

  it('指定的票：逗号、空格、顿号都能隔开，6 位数字补交易所', () => {
    const rule = accepted({ ...emptyAshareForm(), name: 'n', symbols: '600519, 000001；300750 600519' })
    expect(rule.symbols).toEqual(['600519.XSHG', '000001.XSHE', '300750.XSHE'])
  })

  it('自选列表：交上去的是列表此刻的成员', () => {
    const rule = accepted({ ...emptyAshareForm(), name: 'n', scope: 'watchlist_group', list: 'w1' })
    expect(rule.group).toEqual({ id: 'w1', name: '核心' })
    expect(rule.symbols).toEqual(['600519.XSHG', '000001.XSHE'])
    expect(requestOf({ ...emptyAshareForm(), name: 'n', scope: 'watchlist_group', list: 'nope' }, [list])).toEqual({
      ok: false,
      problem: '选一张自选列表',
    })
  })

  it('比较条件：数写不对在界面就拦；封单额写万元，交上去是元', () => {
    const base = { ...emptyAshareForm(), name: 'n', scope: 'all' as const }
    expect(requestOf({ ...base, conditions: [{ field: 'changePercent', op: '>=', value: 'x' }] }, [])).toEqual({
      ok: false,
      problem: '比较条件要填数字',
    })
    expect(accepted({ ...base, conditions: [{ field: 'sealAmount', op: '<', value: '3000' }] }).conditions).toEqual([
      { field: 'sealAmount', op: '<', value: 3000 },
    ])
    expect(accepted({ ...emptyAshareForm('ladder'), name: 'n', scope: 'all', sealWan: '3000' }).threshold).toBe(3e7)
  })

  it('各类型的默认表单服务都认', () => {
    const forms: AshareForm[] = [
      { ...emptyAshareForm('abnormal'), name: 'a', symbols: '600519' },
      { ...emptyAshareForm('sector'), name: 'b', targets: '半导体, 机器人', thresholdPct: '2' },
      { ...emptyAshareForm('sector'), name: 'b', targets: '半导体', sectorTrigger: 'momentum', windowMinutes: '10' },
      { ...emptyAshareForm('volume_delta'), name: 'c' },
      { ...emptyAshareForm('volume_delta'), name: 'c', metric: 'amount', amountWan: '500' },
      { ...emptyAshareForm('date'), name: 'd', symbols: '600519', remindDate: '2026-12-01', leadDays: '2' },
      {
        ...emptyAshareForm('market'),
        name: 'e',
        scope: 'all',
        conditions: [{ field: 'turnoverRate', op: '>', value: '20' }],
      },
    ]
    for (const form of forms) expect(() => accepted(form)).not.toThrow()
    expect(accepted(forms[1]!).targets).toEqual([
      { code: '半导体', name: '半导体' },
      { code: '机器人', name: '机器人' },
    ])
    expect(accepted(forms[3]!).cooldownSeconds).toBe(300)
    expect(accepted(forms[4]!).thresholdAmount).toBe(5e6)
  })

  it('服务那边的校验照样管：缺名字、缺条件', () => {
    const request = requestOf({ ...emptyAshareForm(), name: '', symbols: '600519' }, [])
    expect(request.ok && readAshareRule(request.body, stamp)).toMatchObject({ problem: { id: 'alerts.ashare.noName' } })
  })
})

describe('改规则：服务里的规则回到表单，再交上去不变', () => {
  it('来回一趟', () => {
    const forms: AshareForm[] = [
      {
        ...emptyAshareForm(),
        name: '涨停',
        scope: 'sector',
        board: '半导体',
        severity: 'warn',
        to: ['d1'],
        message: '看',
      },
      {
        ...emptyAshareForm('sector'),
        name: 'b',
        targets: '半导体',
        sectorTrigger: 'momentum',
        windowMinutes: '10',
        direction: 'down',
      },
      { ...emptyAshareForm('volume_delta'), name: 'c', metric: 'amount', amountWan: '500' },
      { ...emptyAshareForm('ladder'), name: 'd', scope: 'all', direction: 'down', sealWan: '1234' },
    ]
    for (const form of forms) {
      const rule = accepted(form)
      const again = requestOf(formOf(rule), [list])
      expect(again.ok && readAshareRule(again.body, stamp)).toEqual({ rule })
    }
  })
})

describe('列表里的一句话', () => {
  it('写清盯什么、怎么触发', () => {
    expect(describeAshare(accepted({ ...emptyAshareForm(), name: 'n', scope: 'sector', board: '半导体' }))).toBe(
      '板块 半导体 · 在涨停池',
    )
    expect(describeAshare(accepted({ ...emptyAshareForm('ladder'), name: 'n', scope: 'all' }))).toBe(
      '全市场 · 涨停封单额 ≤ 3000 万元',
    )
    expect(
      describeAshare(
        accepted({ ...emptyAshareForm('sector'), name: 'n', targets: '半导体', sectorTrigger: 'momentum' }),
      ),
    ).toBe('半导体 · 5 分钟涨 3%')
    expect(
      describeAshare(
        accepted({
          ...emptyAshareForm('market'),
          name: 'n',
          scope: 'all',
          conditions: [
            { field: 'turnoverRate', op: '>=', value: '20' },
            { field: 'limitUp', op: 'truth', value: '' },
          ],
          logic: 'or',
        }),
      ),
    ).toBe('全市场 · 换手率（%） ≥ 20 或 在涨停池')
  })
})
