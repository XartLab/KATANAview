// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { isMessage, messageText } from '@katanaview/ledger'
import { applyRiskAction, checkLimit, livePending, previewChange, type RiskAction } from './actions.ts'
import { COOLDOWN_MS, emptyRiskData, PENDING_TTL_MS, type Limit, type RiskData } from './types.ts'

// 限额改动的校验与冷却状态机（决策记录 0021）。时钟是传进去的数字，不等真的 24 小时。

const loss = (value: string, extra: Partial<Limit> = {}): Limit => ({
  kind: 'dailyLoss',
  accountId: 'a',
  value,
  action: 'reduceOnly',
  lossThreshold: null,
  ...extra,
})
const reason = (result: ReturnType<typeof checkLimit>) => (isMessage(result) ? messageText(result) : '')
let n = 0
const id = () => `x${++n}`
const set = (data: RiskData, limit: Limit, wall: number, confirmed = true) =>
  applyRiskAction(data, { type: 'limit.set', limit, confirmed }, wall, id)
const must = (result: ReturnType<typeof set>) => {
  if (!result.ok) throw new Error(messageText(result.message))
  return result
}

describe('校验', () => {
  it('不带确认就拒；金额要大于 0；笔数要是整数；百分比在 0 到 100 之间；动作要在这种限额的范围内', () => {
    expect(set(emptyRiskData(), loss('50'), 0, false)).toMatchObject({ ok: false, code: 'confirm' })
    expect(reason(checkLimit(loss('0')))).toContain('大于 0')
    expect(reason(checkLimit(loss('-5')))).toContain('大于 0')
    expect(reason(checkLimit(loss('abc')))).toContain('十进制')
    expect(reason(checkLimit({ ...loss('2.5'), kind: 'maxTrades' }))).toContain('整数')
    expect(reason(checkLimit({ ...loss('101'), kind: 'topConcentration' }))).toContain('0 到 100')
    expect(checkLimit({ ...loss('50'), kind: 'topConcentration' })).toMatchObject({ value: '50' })
    expect(reason(checkLimit({ ...loss('5'), kind: 'maxTrades', action: 'lock' }))).toContain('没有这个动作')
    expect(reason(checkLimit({ ...loss('5'), kind: 'nope' }))).toContain('不认得')
    expect(reason(checkLimit(loss('50', { lossThreshold: '3' })))).toContain('没有亏损阈值')
    expect(checkLimit({ ...loss('3'), kind: 'consecutiveLosses', lossThreshold: undefined })).toMatchObject({
      lossThreshold: '0',
    })
    expect(reason(checkLimit({ ...loss('3'), kind: 'consecutiveLosses', lossThreshold: '-1' }))).toContain('不小于 0')
  })

  it('规范化数字：050.0 存成 50', () => {
    const result = must(set(emptyRiskData(), loss('050.0'), 0))
    expect(result.data.limits[0].value).toBe('50')
  })
})

describe('新增与收紧立即生效', () => {
  it('新增', () => {
    const result = must(set(emptyRiskData(), loss('100'), 0))
    expect(result).toMatchObject({ effect: 'applied' })
    expect(result.data.limits).toEqual([loss('100')])
  })

  it('收紧立即生效，并作废这条限额待生效的放宽', () => {
    let data = must(set(emptyRiskData(), loss('100'), 0)).data
    data = must(set(data, loss('300'), 10)).data
    expect(data.pending).toHaveLength(1)
    const tight = must(set(data, loss('50'), 20))
    expect(tight.effect).toBe('applied')
    expect(tight.data.limits[0].value).toBe('50')
    expect(tight.data.pending).toEqual([])
  })

  it('没变就说没变；有待生效的放宽时，改回现在的值等于取消它', () => {
    const data = must(set(emptyRiskData(), loss('100'), 0)).data
    expect(set(data, loss('100'), 5)).toMatchObject({ ok: false, code: 'nochange' })
    const pending = must(set(data, loss('300'), 10)).data
    expect(must(set(pending, loss('100'), 20))).toMatchObject({ effect: 'removed' })
  })
})

describe('放宽的冷却', () => {
  const start = must(set(emptyRiskData(), loss('100'), 0)).data

  it('放宽进待生效：旧限额照旧，冷却 24 小时、7 天作废', () => {
    const result = must(set(start, loss('300'), 1000))
    expect(result.effect).toBe('pending')
    expect(result.data.limits[0].value).toBe('100')
    expect(result.pending).toMatchObject({
      createdAt: 1000,
      confirmableAt: 1000 + COOLDOWN_MS,
      expiresAt: 1000 + PENDING_TTL_MS,
      proposed: { value: '300' },
    })
  })

  it('23:59:59.999 点不了确认，24:00:00 能点；点了才换成新值', () => {
    const pending = must(set(start, loss('300'), 1000))
    const confirm: RiskAction = { type: 'pending.confirm', id: pending.pending!.id }
    expect(applyRiskAction(pending.data, confirm, 1000 + COOLDOWN_MS - 1, id)).toMatchObject({
      ok: false,
      code: 'cooldown',
    })
    const done = applyRiskAction(pending.data, confirm, 1000 + COOLDOWN_MS, id)
    expect(done).toMatchObject({ ok: true, effect: 'applied' })
    if (done.ok) {
      expect(done.data.limits[0].value).toBe('300')
      expect(done.data.pending).toEqual([])
    }
  })

  it('不点确认就一直挂着，不自动生效；7 天到了作废，再确认被拒', () => {
    const pending = must(set(start, loss('300'), 1000))
    expect(livePending(pending.data, 1000 + PENDING_TTL_MS - 1).pending).toHaveLength(1)
    expect(livePending(pending.data, 1000 + PENDING_TTL_MS).pending).toHaveLength(0)
    expect(
      applyRiskAction(pending.data, { type: 'pending.confirm', id: pending.pending!.id }, 1000 + PENDING_TTL_MS, id),
    ).toMatchObject({ ok: false, code: 'expired' })
  })

  it('同一条再放宽：旧的待生效作废，冷却重新计时', () => {
    const first = must(set(start, loss('300'), 1000))
    const second = must(set(first.data, loss('500'), 5000))
    expect(second.data.pending).toHaveLength(1)
    expect(second.pending).toMatchObject({ createdAt: 5000, confirmableAt: 5000 + COOLDOWN_MS })
    expect(
      applyRiskAction(second.data, { type: 'pending.confirm', id: first.pending!.id }, 1000 + COOLDOWN_MS, id),
    ).toMatchObject({ ok: false, code: 'unknown' })
  })

  it('删除是放宽（待生效，冷却后确认才真删）；换成更弱的动作也是', () => {
    const del = applyRiskAction(
      start,
      { type: 'limit.delete', accountId: 'a', kind: 'dailyLoss', confirmed: true },
      0,
      id,
    )
    expect(del).toMatchObject({ ok: true, effect: 'pending' })
    if (del.ok) {
      expect(del.data.limits).toHaveLength(1)
      const confirmed = applyRiskAction(del.data, { type: 'pending.confirm', id: del.pending!.id }, COOLDOWN_MS, id)
      expect(confirmed).toMatchObject({ ok: true })
      if (confirmed.ok) expect(confirmed.data.limits).toEqual([])
    }
    expect(must(set(start, loss('100', { action: 'notify' }), 0)).effect).toBe('pending')
  })

  it('取消待生效', () => {
    const pending = must(set(start, loss('300'), 1000))
    const cancel = applyRiskAction(pending.data, { type: 'pending.cancel', id: pending.pending!.id }, 2000, id)
    expect(cancel).toMatchObject({ ok: true, effect: 'removed' })
    if (cancel.ok) expect(cancel.data.pending).toEqual([])
  })

  it('不同账户、不同类型各管各的', () => {
    let data = must(set(start, loss('50', { accountId: 'b' }), 0)).data
    data = must(set(data, loss('300'), 10)).data
    expect(data.pending.map((item) => item.key)).toEqual(['dailyLoss@a'])
    expect(data.limits.map((item) => `${item.accountId}:${item.value}`).sort()).toEqual(['a:100', 'b:50'])
  })
})

describe('previewChange（确认对话框用）', () => {
  const data = must(set(emptyRiskData(), loss('100'), 0)).data
  it('分清新增、收紧、放宽、删除、没变', () => {
    const target = { accountId: 'a', kind: 'dailyLoss' as const }
    expect(previewChange(emptyRiskData(), loss('100'), target)).toMatchObject({ change: 'new', immediate: true })
    expect(previewChange(data, loss('50'), target)).toMatchObject({ change: 'tighten', immediate: true })
    expect(previewChange(data, loss('200'), target)).toMatchObject({ change: 'loosen', immediate: false })
    expect(previewChange(data, null, target)).toMatchObject({ change: 'delete', immediate: false })
    expect(previewChange(data, loss('100'), target)).toMatchObject({ change: 'same' })
  })
})
