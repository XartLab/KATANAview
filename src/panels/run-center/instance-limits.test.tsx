// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineInstance, EnginePreview, EngineSnapshot, EngineStrategy } from '@katanaview/market/wire/engine'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { EngineStore } from '../../connections/service/engine'
import { activateLocale, i18n } from '../../i18n/i18n'
import { CapInputs, InstanceLimitsForm, InstanceLimitsStatus } from './InstanceLimits'
import { PreviewEstimate } from './PreviewEstimate'
import {
  capDraftOf,
  changedCaps,
  expectedCaps,
  fillSuggested,
  instanceActions,
  instanceLed,
  instanceStateName,
  isRealMoney,
  parseCapDraft,
  timeLeft,
} from './run-center-model'

// 实例的单笔与持仓名义上限、启动预估：模型函数和实例卡各状态的静态渲染。数都来自快照和引擎的回答。

beforeAll(() => activateLocale('zh-CN'))

const DISABLED_ATTR = /\sdisabled(?=[\s=>])/
const render = (node: ReactNode) => renderToString(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const store = {} as EngineStore

const instance = (patch: Partial<EngineInstance> = {}): EngineInstance => ({
  id: 'trend-btc',
  catalogId: 'trend_donchian',
  catalogVersion: '1.0.0',
  account: 'OKX-001',
  symbols: ['BTC-USDT-SWAP.OKX'],
  params: {},
  state: 'running',
  fillsToday: 0,
  pnlToday: '0',
  ...patch,
})
const strategy = (patch: Partial<EngineStrategy> = {}) =>
  ({ strategyId: 'trend-btc', side: 'flat', ...patch }) as EngineStrategy
const status = (row: EngineInstance, plan?: EngineStrategy, now = 0) =>
  render(<InstanceLimitsStatus instance={row} strategy={plan} now={now} store={store} />)

describe('模型', () => {
  it('两项都必填且大于 0；只要求部分时空着的不带', () => {
    expect(parseCapDraft(capDraftOf(undefined))).toEqual({
      ok: false,
      errors: { maxNotional: '要填大于 0 的数', maxPositionNotional: '要填大于 0 的数' },
    })
    expect(parseCapDraft({ maxNotional: ' 10 ', maxPositionNotional: '20' })).toEqual({
      ok: true,
      values: { maxNotional: '10', maxPositionNotional: '20' },
    })
    expect(parseCapDraft({ maxNotional: '', maxPositionNotional: '20' }, [])).toEqual({
      ok: true,
      values: { maxPositionNotional: '20' },
    })
    expect(parseCapDraft({ maxNotional: '0', maxPositionNotional: '' }, []).ok).toBe(false)
  })

  it('只发改了的项；确认放宽的现值取实例自身上限', () => {
    const own = { maxNotional: '1000', maxPositionNotional: null }
    expect(changedCaps({ maxNotional: '1000.0', maxPositionNotional: '50' }, own)).toEqual({
      maxPositionNotional: '50',
    })
    expect(expectedCaps(['maxNotional', 'maxPositionNotional'], own)).toEqual({ maxNotional: '1000' })
  })

  it('建议值只换没改过的项；没有建议就清空', () => {
    const old = { maxNotional: '7', maxPositionNotional: '8' }
    expect(fillSuggested(old, ['maxNotional'], { maxNotional: '1', maxPositionNotional: '2' })).toEqual({
      maxNotional: '7',
      maxPositionNotional: '2',
    })
    expect(fillSuggested(old, [], null)).toEqual({ maxNotional: '', maxPositionNotional: '' })
  })

  it('没说是不是真钱按真钱；剩余时间；待设置只能停止', () => {
    expect(isRealMoney({})).toBe(true)
    expect(isRealMoney({ realMoney: true })).toBe(true)
    expect(isRealMoney({ realMoney: false } as EngineSnapshot['engine'])).toBe(false)
    expect(timeLeft(90 * 60_000, 0)).toBe('1 小时 30 分钟')
    expect(timeLeft(25 * 3600_000, 0)).toBe('1 天 1 小时')
    expect(timeLeft(1000, 0)).toBe('1 分钟')
    expect(instanceStateName('needs_setup')).toBe('待设置')
    expect(instanceLed('needs_setup')).toBe('warn')
    expect(instanceActions('needs_setup')).toEqual(['stop'])
    expect(instanceActions('paused')).toContain('resume')
  })
})

describe('实例卡', () => {
  it('待设置：缺什么原样写；表单两项必填并写明还要点恢复', () => {
    const row = instance({
      state: 'needs_setup',
      setupMissing: [
        { code: 'max_notional_missing', message: '没设单笔额度 max_notional', param: 'max_notional', shortfall: null },
        { code: 'free_margin_short', message: '可用保证金差 12 USDT', param: null, shortfall: '12' },
      ],
    })
    const html = status(row, strategy({ limits: null }))
    expect(html).toContain('没设单笔额度 max_notional')
    expect(html).toContain('可用保证金差 12 USDT')
    expect(html).toContain('单笔上限 未设 · 仓位上限 未设 USDT')
    const form = render(<InstanceLimitsForm instance={row} realMoney store={store} />)
    expect(form).toContain('单笔名义上限')
    expect(form).toContain('最大仓位（金额）')
    expect(form).toContain('点「恢复」才开始下单')
  })

  it('运行中：生效上限来自快照；不挂止损的策略空仓也写没有止损', () => {
    const html = status(
      instance(),
      strategy({ limits: { maxNotional: '1000', maxPositionNotional: '5000' }, placesStop: false }),
    )
    expect(html).toContain('单笔上限 1000 · 仓位上限 5000 USDT')
    expect(html).toContain('这个策略没有止损')
    expect(status(instance(), strategy({ placesStop: true }))).not.toContain('这个策略没有止损')
  })

  it('待确认的放宽：冷却中写还有多久、确认是灰的；到点写多久内作废', () => {
    const row = instance({
      limitsPending: [{ field: 'maxNotional', value: '2000', confirmableAt: 2 * 3600_000, expiresAt: 26 * 3600_000 }],
    })
    const cooling = status(row, undefined, 0)
    expect(cooling).toContain('单笔名义上限 放宽到 2000：还有 2 小时 0 分钟 才能确认')
    expect(cooling).toContain('取消放宽')
    expect(cooling).toMatch(DISABLED_ATTR)
    const ready = status(row, undefined, 2 * 3600_000)
    expect(ready).toContain('冷却已到，1 天 0 小时 内不确认就作废')
    expect(ready).not.toMatch(DISABLED_ATTR)
  })

  it('建议值的项标「建议值，可改」', () => {
    const html = render(
      <CapInputs
        draft={{ maxNotional: '100', maxPositionNotional: '' }}
        errors={{}}
        suggested={['maxNotional']}
        onChange={() => {}}
      />,
    )
    expect(html.match(/建议值，可改/g)).toHaveLength(1)
  })
})

const PREVIEW: EnginePreview = {
  reason: null,
  currency: 'USDT',
  equity: '10000',
  price: '150',
  estimate: {
    quantity: '2',
    notional: '300',
    equityPct: '3',
    marginUpperBound: '300',
    hasStop: true,
    stopPrice: '140',
    stopDistance: '10',
    maxLoss: '20',
    exceedsMaxNotional: false,
    noOrderReason: null,
  },
  suggested: null,
}
const preview = (value: EnginePreview) => render(<PreviewEstimate result={{ ok: true, preview: value }} pending={false} />)

describe('启动预估', () => {
  it('数量、名义、1 倍杠杆保证金上限、止损和最大亏损原样摆出', () => {
    const html = preview(PREVIEW)
    for (const text of ['预计数量', '300 USDT', '保证金上限（1 倍杠杆）', '140', '20 USDT'])
      expect(html).toContain(text)
    expect(html).not.toContain('不会下单')
  })

  it('不会下单写原因；没有止损写明、不写止损价；超单笔上限写明', () => {
    const html = preview({
      ...PREVIEW,
      estimate: {
        ...PREVIEW.estimate!,
        hasStop: false,
        stopPrice: null,
        maxLoss: null,
        exceedsMaxNotional: true,
        noOrderReason: '不会下单: 数量低于最小下单量',
      },
    })
    expect(html).toContain('数量低于最小下单量')
    expect(html).toContain('这个策略没有止损')
    expect(html).toContain('超过单笔名义上限')
    expect(html).not.toContain('止损价')
  })

  it('ok=false 原样显示引擎的话；预估不了写原因', () => {
    expect(render(<PreviewEstimate result={{ ok: false, message: '这个策略暂不支持预估' }} pending={false} />)).toContain(
      '这个策略暂不支持预估',
    )
    expect(preview({ ...PREVIEW, estimate: null, reason: '历史 K 线不够 (只有 3 根), 预估不了' })).toContain(
      '历史 K 线不够 (只有 3 根), 预估不了',
    )
  })
})
