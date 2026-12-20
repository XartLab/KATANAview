// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { resolveSettings } from '../../kit/config'
import type { Layer, MenuEntry, PanelAction, PanelContext } from '../../kit/types'
import { COMPARE_REF } from './compare'
import {
  mergeScales,
  priceAxisEntries,
  priceScaleOptions,
  scaleEntries,
  secondaryAxisEntries,
  syncAutoScale,
} from './price-scale'
import { chartSpec } from '../spec'

type Item = Extract<MenuEntry, { type: 'item' }>
const find = (entries: readonly MenuEntry[], label: string): Item => {
  const found = entries.find((entry): entry is Item => entry.type === 'item' && entry.label === label)
  if (!found) throw new Error(`没有「${label}」`)
  return found
}
const submenu = (entries: readonly MenuEntry[], label: string) => {
  const found = entries.find((entry) => entry.type === 'submenu' && entry.label === label)
  if (found?.type !== 'submenu') throw new Error(`没有子菜单「${label}」`)
  return found.entries
}

function fakeCtx(settings: Record<string, unknown> = {}, layers: Layer[] = []) {
  const actions: PanelAction[] = []
  const ctx = {
    settings: resolveSettings(chartSpec, settings as never),
    instance: { id: 'w', config: { layers } },
    dispatch: (action: PanelAction) => {
      actions.push(action)
      return { ok: true }
    },
  } as unknown as PanelContext
  return { ctx, actions }
}
const compare = (id: string, axis?: 'new'): Layer => ({
  id,
  ref: COMPARE_REF,
  hidden: false,
  params: { symbol: 'SIM2USDT-PERP.SIM', ...(axis ? { axis } : {}) },
})
const sets = (actions: readonly PanelAction[]) =>
  actions.filter((action) => action.type === 'set').map((action) => [action.key, action.value])

describe('价格轴设置 → 引擎选项', () => {
  it('默认：常规、自动缩放、右边、不锁比例、按全部缩放（跟没有这几项之前一样）', () => {
    expect(priceScaleOptions({})).toEqual({
      mode: 'normal',
      inverted: false,
      autoScale: true,
      marginTop: 0.05,
      marginBottom: 0.05,
      side: 'right',
      lockRatio: false,
      mainOnly: false,
    })
  })

  it('以 100 为基准、左边、锁比例、只按主图缩放；锁比例时自动缩放不起作用；不认得的值按默认', () => {
    expect(priceScaleOptions({ priceScale: 'indexed' }).mode).toBe('indexed')
    expect(priceScaleOptions({ priceScale: 'bogus' }).mode).toBe('normal')
    expect(priceScaleOptions({ priceScaleSide: 'left' }).side).toBe('left')
    expect(priceScaleOptions({ priceScaleSide: 'top' }).side).toBe('right')
    expect(priceScaleOptions({ scalePriceOnly: true }).mainOnly).toBe(true)
    const locked = priceScaleOptions({ lockPriceRatio: true, autoScale: true })
    expect([locked.lockRatio, locked.autoScale]).toEqual([true, false])
  })

  it('设置窗的价格轴一节有新的几项，默认值跟没有时一样', () => {
    const fields = Object.fromEntries(chartSpec.fields.map((field) => [field.key, field]))
    expect(fields.priceScale).toMatchObject({
      tab: 'priceAxis',
      options: expect.arrayContaining([['indexed', expect.objectContaining({ message: '以 100 为基准' })]]),
    })
    expect(fields.priceScaleSide).toMatchObject({ tab: 'priceAxis', type: 'enum', default: 'right' })
    expect(fields.lockPriceRatio).toMatchObject({ tab: 'priceAxis', type: 'bool', default: false })
    expect(fields.scalePriceOnly).toMatchObject({ tab: 'priceAxis', type: 'bool', default: false })
  })
})

describe('比例菜单', () => {
  it('顺序：自动缩放、锁定比例、只按主图缩放、反转，坐标四种，价格轴位置', () => {
    const entries = scaleEntries(fakeCtx().ctx)
    expect(entries.map((entry) => (entry.type === 'separator' ? '—' : entry.label))).toEqual([
      '自动缩放',
      '锁定价格与 K 线比例',
      '只按主图缩放',
      '反转',
      '—',
      '常规',
      '百分比',
      '以 100 为基准',
      '对数',
      '—',
      '移到左边',
      '合并价格轴到左边',
      '合并价格轴到右边',
    ])
  })

  it('以 100 为基准：选中打勾，再点一次回到常规', () => {
    const first = fakeCtx()
    find(scaleEntries(first.ctx), '以 100 为基准').onSelect()
    expect(sets(first.actions)).toEqual([['priceScale', 'indexed']])
    const again = fakeCtx({ priceScale: 'indexed' })
    expect(find(scaleEntries(again.ctx), '以 100 为基准').checked).toBe(true)
    expect(find(scaleEntries(again.ctx), '常规').checked).toBe(false)
    find(scaleEntries(again.ctx), '以 100 为基准').onSelect()
    expect(sets(again.actions)).toEqual([['priceScale', 'normal']])
  })

  it('锁定比例和自动缩放互斥：锁上关自动，开自动解开锁；默认自动缩放是勾着的', () => {
    const fresh = fakeCtx()
    expect(find(scaleEntries(fresh.ctx), '自动缩放').checked).toBe(true)
    expect(find(scaleEntries(fresh.ctx), '锁定价格与 K 线比例').checked).toBe(false)
    find(scaleEntries(fresh.ctx), '锁定价格与 K 线比例').onSelect()
    expect(sets(fresh.actions)).toEqual([
      ['lockPriceRatio', true],
      ['autoScale', false],
    ])
    const locked = fakeCtx({ lockPriceRatio: true, autoScale: false })
    expect(find(scaleEntries(locked.ctx), '锁定价格与 K 线比例').checked).toBe(true)
    expect(find(scaleEntries(locked.ctx), '自动缩放').checked).toBe(false)
    find(scaleEntries(locked.ctx), '自动缩放').onSelect()
    expect(sets(locked.actions)).toEqual([
      ['autoScale', true],
      ['lockPriceRatio', false],
    ])
    // 解锁后自动缩放仍是关的，照 TradingView。
    const unlock = fakeCtx({ lockPriceRatio: true, autoScale: false })
    find(scaleEntries(unlock.ctx), '锁定价格与 K 线比例').onSelect()
    expect(sets(unlock.actions)).toEqual([['lockPriceRatio', false]])
  })

  it('锁着比例时即使 autoScale 还是勾着，自动缩放也显示没勾', () => {
    const { ctx } = fakeCtx({ lockPriceRatio: true, autoScale: true })
    expect(find(scaleEntries(ctx), '自动缩放').checked).toBe(false)
  })

  it('只按主图缩放：切换设置', () => {
    const { ctx, actions } = fakeCtx()
    find(scaleEntries(ctx), '只按主图缩放').onSelect()
    expect(sets(actions)).toEqual([['scalePriceOnly', true]])
  })

  it('价格轴位置：写另一边', () => {
    const right = fakeCtx()
    find(scaleEntries(right.ctx), '移到左边').onSelect()
    expect(sets(right.actions)).toEqual([['priceScaleSide', 'left']])
    const left = fakeCtx({ priceScaleSide: 'left' })
    find(scaleEntries(left.ctx), '移到右边').onSelect()
    expect(sets(left.actions)).toEqual([['priceScaleSide', 'right']])
  })
})

describe('合并所有价格轴', () => {
  const layers = [compare('a'), compare('b', 'new'), { id: 'rsi', ref: 'rsi', hidden: false }, compare('c', 'new')]

  it('主价格轴放到选的那边，新价格坐标轴上的比较品种都改回主图价格轴（别的参数留着），别的图层不动', () => {
    const { ctx, actions } = fakeCtx({}, layers)
    mergeScales(ctx, 'left')
    expect(actions).toEqual([
      { type: 'set', key: 'priceScaleSide', value: 'left' },
      { type: 'layer', id: 'b', params: { symbol: 'SIM2USDT-PERP.SIM' } },
      { type: 'layer', id: 'c', params: { symbol: 'SIM2USDT-PERP.SIM' } },
    ])
  })

  it('菜单里放在左边 / 右边；没有拆开的价格轴、主价格轴已经在那边时置灰，只有一条轴挪个边仍可用', () => {
    const split = fakeCtx({}, layers)
    const entries = scaleEntries(split.ctx).filter(
      (entry): entry is Item => entry.type === 'item' && entry.label.startsWith('合并价格轴到'),
    )
    expect(entries.map((entry) => [entry.label, entry.disabled])).toEqual([
      ['合并价格轴到左边', false],
      ['合并价格轴到右边', false],
    ])
    entries[0].onSelect()
    expect(split.actions[0]).toEqual({ type: 'set', key: 'priceScaleSide', value: 'left' })
    const single = fakeCtx({}, [compare('a')])
    const merged = scaleEntries(single.ctx).filter(
      (entry): entry is Item => entry.type === 'item' && entry.label.startsWith('合并价格轴到'),
    )
    expect(merged.map((entry) => [entry.label, entry.disabled])).toEqual([
      ['合并价格轴到左边', false],
      ['合并价格轴到右边', true],
    ])
  })

  it('副价格轴上右键只有合并', () => {
    const { ctx } = fakeCtx({}, layers)
    expect(secondaryAxisEntries(ctx).map((entry) => (entry.type === 'separator' ? '—' : entry.label))).toEqual([
      '合并价格轴到左边',
      '合并价格轴到右边',
    ])
  })
})

describe('价格轴菜单', () => {
  it('比例的全部项，加上标签、线、重置价格轴；没有引擎时重置置灰', () => {
    const { ctx } = fakeCtx()
    const entries = priceAxisEntries(ctx, undefined)
    expect(entries.map((entry) => (entry.type === 'separator' ? '—' : entry.label))).toEqual([
      ...scaleEntries(ctx).map((entry) => (entry.type === 'separator' ? '—' : entry.label)),
      '—',
      '标签',
      '线',
      '—',
      '重置价格轴',
    ])
    expect(find(entries, '重置价格轴').disabled).toBe(true)
  })

  it('重置价格轴：回到自动缩放（引擎负责锁着比例时重新贴合再锁）', () => {
    const calls: boolean[] = []
    const { ctx } = fakeCtx()
    find(priceAxisEntries(ctx, { setAutoScale: (on: boolean) => calls.push(on) } as never), '重置价格轴').onSelect()
    expect(calls).toEqual([true])
  })

  it('标签与线各自勾选：最高 / 最低、买一 / 卖一、指标名 / 值、最新价各是一个多选；倒计时是 关 / 标签 / 线 / 两者', () => {
    const { ctx, actions } = fakeCtx({ highLow: ['line'], bidAsk: [] })
    const entries = priceAxisEntries(ctx, undefined)
    const labels = submenu(entries, '标签')
    const lines = submenu(entries, '线')
    expect(labels.map((entry) => entry.type === 'item' && [entry.label, entry.checked])).toEqual([
      ['品种名', false],
      ['最新价', true],
      ['指标名', false],
      ['指标值', true],
      ['最高 / 最低', false],
      ['买一 / 卖一', false],
      ['倒计时', true],
    ])
    expect(lines.map((entry) => entry.type === 'item' && [entry.label, entry.checked])).toEqual([
      ['最新价', true],
      ['最高 / 最低', true],
      ['买一 / 卖一', false],
    ])
    // 商品代码默认「值、线形图」→ 关标签剩线形图；最高 / 最低 line → 开标签成「值、线形图」；买一 / 卖一 空 → 开线；倒计时 label → 关；
    // 最新价的线（从默认出发）→ 关线剩值；品种名 → 开名称（值、线形图还在，按选项的顺序排）；指标值（默认开）→ 关成空；指标名 → 开。
    find(labels, '最新价').onSelect()
    find(labels, '最高 / 最低').onSelect()
    find(lines, '买一 / 卖一').onSelect()
    find(labels, '倒计时').onSelect()
    find(lines, '最新价').onSelect()
    find(labels, '品种名').onSelect()
    find(labels, '指标值').onSelect()
    find(labels, '指标名').onSelect()
    expect(sets(actions)).toEqual([
      ['symbolLabel', ['line']],
      ['highLow', ['value', 'line']],
      ['bidAsk', ['line']],
      ['axisCountdown', 'off'],
      ['symbolLabel', ['value']],
      ['symbolLabel', ['name', 'value', 'line']],
      ['studyLabels', []],
      ['studyLabels', ['name', 'value']],
    ])
  })

  it('旧的 axisHighLow / axisBidAsk 不再认：菜单读的是新的多选，旧键按默认（都没勾）', () => {
    const { ctx } = fakeCtx({ axisHighLow: 'both', axisBidAsk: 'both' })
    const labels = submenu(priceAxisEntries(ctx, undefined), '标签')
    expect(find(labels, '最高 / 最低').checked).toBe(false)
    expect(find(labels, '买一 / 卖一').checked).toBe(false)
  })

  it('商品代码一个都没选（隐藏）时，菜单里三项都没勾；勾回一项给出只含这一项的列表', () => {
    const { ctx, actions } = fakeCtx({ symbolLabel: [] })
    const entries = priceAxisEntries(ctx, undefined)
    const labels = submenu(entries, '标签')
    const lines = submenu(entries, '线')
    expect(find(labels, '品种名').checked).toBe(false)
    expect(find(labels, '最新价').checked).toBe(false)
    expect(find(lines, '最新价').checked).toBe(false)
    find(lines, '最新价').onSelect()
    expect(sets(actions)).toEqual([['symbolLabel', ['line']]])
  })
})

describe('引擎里的自动缩放变了：设置里的勾跟着对上（#219）', () => {
  it('手动拖了价格轴（引擎转手动）：自动缩放设置变成关', () => {
    const { ctx, actions } = fakeCtx()
    syncAutoScale(ctx, false)
    expect(sets(actions)).toEqual([['autoScale', false]])
  })

  it('双击价格轴回自动：设置变成开；旧的「缩放：手动」一并改回自动', () => {
    const off = fakeCtx({ autoScale: false })
    syncAutoScale(off.ctx, true)
    expect(sets(off.actions)).toEqual([['autoScale', true]])
    const manual = fakeCtx({ scaleMode: 'manual' })
    syncAutoScale(manual.ctx, true)
    expect(sets(manual.actions)).toEqual([
      ['autoScale', true],
      ['scaleMode', 'auto'],
    ])
  })

  it('设置已经是这个状态（自己引起的变化、锁着比例时本来就不自动）：什么也不做', () => {
    for (const [settings, on] of [
      [{}, true],
      [{ autoScale: false }, false],
      [{ scaleMode: 'manual' }, false],
      [{ lockPriceRatio: true }, false],
    ] as const) {
      const { ctx, actions } = fakeCtx(settings)
      syncAutoScale(ctx, on)
      expect(actions).toEqual([])
    }
  })
})
