// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineInstance, EnginePreview, EngineStrategy } from '@katanaview/market/wire/engine'
import { previewAllowsStart, UNREADABLE_GATE } from '@katanaview/market/wire/engine'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { EngineStore } from '../../connections/service/engine'
import { activateLocale, i18n } from '../../i18n/i18n'
import { AccountLineNotes } from './AccountLineNotes'
import { CapInputs, InstanceLimitsForm, InstanceLimits } from './InstanceLimits'
import { PreviewEstimate } from './PreviewEstimate'
import {
  stoppedHolder,
  capDraftOf,
  accountLine,
  accountStopOf,
  changedCaps,
  equityShare,
  lineSum,
  suggestedCaps,
  expectedCaps,
  fillSuggested,
  instanceActions,
  instanceLed,
  instanceStateName,
  isRealMoney,
  limitsNotApplied,
  lockName,
  parseCapDraft,
  timeLeft,
} from './run-center-model'
import { changedExits, exitDraftOf, exitSummary, parseExitDraft, stepRows } from './exit-limits-model'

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
  render(<InstanceLimits instance={row} strategy={plan} now={now} store={store} />)

describe('模型', () => {
  it('两项都必填且大于 0；只要求部分时空着的不带', () => {
    expect(parseCapDraft(capDraftOf(undefined))).toEqual({
      ok: false,
      errors: { maxNotional: '要填大于 0 的数', maxPositionNotional: '要填大于 0 的数' },
    })
    expect(parseCapDraft({ maxNotional: ' 10 ', maxPositionNotional: '20', drawdownStop: '' })).toEqual({
      ok: true,
      values: { maxNotional: '10', maxPositionNotional: '20' },
    })
    expect(parseCapDraft({ maxNotional: '', maxPositionNotional: '20', drawdownStop: '' }, [])).toEqual({
      ok: true,
      values: { maxPositionNotional: '20' },
    })
    expect(parseCapDraft({ maxNotional: '0', maxPositionNotional: '', drawdownStop: '' }, []).ok).toBe(false)
  })

  it('只发改了的项；确认放宽的现值取实例自身上限', () => {
    const own = { maxNotional: '1000', maxPositionNotional: null, drawdownStop: null }
    expect(changedCaps({ maxNotional: '1000.0', maxPositionNotional: '50' }, own)).toEqual({
      maxPositionNotional: '50',
    })
    expect(expectedCaps(['maxNotional', 'maxPositionNotional'], own)).toEqual({ maxNotional: '1000' })
  })

  it('建议值只换没改过的项；没有建议就清空', () => {
    const old = { maxNotional: '7', maxPositionNotional: '8', drawdownStop: '' }
    expect(fillSuggested(old, ['maxNotional'], { maxNotional: '1', maxPositionNotional: '2' })).toEqual({
      maxNotional: '7',
      maxPositionNotional: '2',
      drawdownStop: '',
    })
    expect(fillSuggested(old, [], null)).toEqual({ maxNotional: '', maxPositionNotional: '', drawdownStop: '' })
  })

  it('是不是真钱：引擎说了照它的；没说按执行模式认；认不出是分不清', () => {
    expect(isRealMoney({ exec: 'sandbox' })).toBe(false)
    expect(isRealMoney({ exec: 'okx-demo' })).toBe(false)
    expect(isRealMoney({ exec: 'okx-live' })).toBe(true)
    expect(isRealMoney({ exec: 'gateway' })).toBe(true)
    expect(isRealMoney({ exec: 'something-new' })).toBeNull()
    expect(isRealMoney({ exec: 'sandbox', realMoney: true })).toBe(true)
    expect(isRealMoney({ exec: 'okx-live', realMoney: false })).toBe(false)
  })

  it('不认识的锁有通用叫法；不认识的状态只留暂停和停止，不给恢复', () => {
    expect(lockName('loss_streak')).toBe('连亏暂停')
    expect(lockName('moon_phase')).toBe('引擎锁（moon_phase）')
    expect(instanceActions('unknown')).toEqual(['pause', 'stop'])
    expect(instanceLed('unknown')).toBe('danger')
  })

  it('剩余时间；待设置只能停止', () => {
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
    expect(html).toContain('单笔上限 没设 · 仓位上限 没设')
    const form = render(<InstanceLimitsForm instance={row} realMoney store={store} />)
    expect(form).toContain('引擎版本太旧，不支持限额，请先升级')
    const own = { maxNotional: null, maxPositionNotional: null, drawdownStop: null }
    expect(render(<InstanceLimitsForm instance={{ ...row, ownLimits: own }} realMoney store={store} />)).not.toContain(
      '版本太旧',
    )
    expect(form).toContain('单笔名义上限')
    expect(form).toContain('最大仓位（金额）')
    expect(form).toContain('点「恢复」才开始下单')
  })

  it('运行中：生效上限来自快照；不挂止损的策略空仓也写没有止损', () => {
    const html = status(
      instance(),
      strategy({ limits: { maxNotional: '1000', maxPositionNotional: '5000', drawdownStop: null }, placesStop: false }),
    )
    expect(html).toContain('单笔上限 1000 USDT · 仓位上限 5000 USDT')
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
        draft={{ maxNotional: '100', maxPositionNotional: '', drawdownStop: '' }}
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
const preview = (value: EnginePreview) =>
  render(<PreviewEstimate result={{ ok: true, preview: value }} pending={false} />)

it('停掉或出错、还占着所填品种的实例被指出来；在跑的、别的品种不指', () => {
  const rows = [
    { id: 'Grid-grid', state: 'stopped', symbols: ['BTC-USDT-SWAP.OKX'] },
    { id: 'Dca-dca', state: 'running', symbols: ['ETH-USDT-SWAP.OKX'] },
  ]
  expect(stoppedHolder(rows, ['btc-usdt-swap.okx'])?.id).toBe('Grid-grid')
  expect(stoppedHolder(rows, ['', 'SOL-USDT-SWAP.OKX, BTC-USDT-SWAP.OKX'])?.id).toBe('Grid-grid')
  expect(stoppedHolder(rows, ['ETH-USDT-SWAP.OKX', 3])).toBeNull()
})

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
    expect(html).toContain('超过单笔名义上限：这样启动，开仓单会被引擎拦下')
    expect(html).not.toContain('止损价')
  })

  it('没有预估就不能启动：太旧写升级，超时写原因并能重试；只有「这个策略没有预估」放行', () => {
    const old = { ok: false, kind: 'too_old', message: "不认识的指令: 'preview'" } as const
    const late = { ok: false, message: 'no preview from the engine within 30 s' } as const
    const none = { ok: false, kind: 'no_estimate', message: '这个策略暂不支持预估' } as const
    expect([null, old, late, none].map(previewAllowsStart)).toEqual([false, false, false, true])
    expect(render(<PreviewEstimate result={old} pending={false} />)).toContain('引擎版本太旧，不支持限额，请先升级')
    const html = render(<PreviewEstimate result={late} pending={false} onRetry={() => {}} />)
    expect(html).toContain('先不能启动：no preview')
    expect(html).toContain('重新预估')
    expect(render(<PreviewEstimate result={none} pending={false} />)).toContain('按你能接受的单笔金额和总持仓自己填')
  })

  it('挂上了但限额没生效：写明引擎报的是什么、停下没有', () => {
    const base = { id: 'Trend-sol', message: 'timeout' }
    expect(limitsNotApplied({ ...base, paused: true, applied: null })).toContain('没有报限额）。已替你暂停它')
    expect(
      limitsNotApplied({
        ...base,
        paused: false,
        applied: { maxNotional: null, maxPositionNotional: '5', drawdownStop: null },
      }),
    ).toContain('最大仓位（金额） 5 · 回撤线 没设），替你暂停也没成功：timeout。请马上')
  })

  it('预估不了写原因', () => {
    expect(preview({ ...PREVIEW, estimate: null, reason: '历史 K 线不够 (只有 3 根), 预估不了' })).toContain(
      '历史 K 线不够 (只有 3 根), 预估不了',
    )
  })
})

describe('出场设置', () => {
  const none = {
    maxNotional: '1000',
    maxPositionNotional: '2000',
    drawdownStop: null,
    maxConsecutiveLosses: null,
    lossPauseMinutes: null,
    maxHoldMinutes: null,
    takeProfitSteps: null,
  }

  it('百分数和引擎的小数串互换只挪小数点；读不懂的不猜', () => {
    const rows = [
      { gain: '5', fraction: '50' },
      { gain: '12.5', fraction: '100' },
    ]
    expect(parseExitDraft({ ...exitDraftOf(undefined), takeProfitSteps: rows }).values.takeProfitSteps).toBe(
      '0.05:0.5,0.125:1',
    )
    expect(stepRows('0.05:0.5,0.125:1')).toEqual(rows)
    expect(stepRows('1e-2:1')).toBeNull()
  })

  it('笔数和分钟要一起填；整数项只收正整数', () => {
    const draft = { ...exitDraftOf(undefined), maxConsecutiveLosses: '3', maxHoldMinutes: '1.5' }
    expect(Object.keys(parseExitDraft(draft).errors).sort()).toEqual(['lossPauseMinutes', 'maxHoldMinutes'])
  })

  it('只发改了的；清空是撤掉；旧引擎没有的项不发；写法不同不算改', () => {
    const own = { ...none, maxHoldMinutes: '240', takeProfitSteps: '0.10:0.50' }
    expect(changedExits(exitDraftOf(own), own)).toEqual({})
    expect(changedExits({ ...exitDraftOf(own), maxHoldMinutes: '' }, own)).toEqual({ maxHoldMinutes: null })
    const legacy = { maxNotional: null, maxPositionNotional: null, drawdownStop: null }
    expect(changedExits({ ...exitDraftOf(undefined), maxHoldMinutes: '5' }, legacy)).toEqual({})
  })

  it('实例卡写引擎读回的设置；改限额表单对旧引擎直说不支持', () => {
    const limits = { ...none, maxConsecutiveLosses: '3', lossPauseMinutes: '60', takeProfitSteps: '0.05:0.5' }
    expect(exitSummary(limits)).toEqual(['连亏 3 笔暂停开仓 60 分钟', '分批止盈：盈利 5% 卖 50%'])
    expect(status(instance(), strategy({ limits }))).toContain('连亏 3 笔暂停开仓 60 分钟')
    const legacy = { maxNotional: null, maxPositionNotional: null, drawdownStop: null }
    const form = (own: NonNullable<EngineInstance['ownLimits']>) =>
      render(<InstanceLimitsForm instance={instance({ ownLimits: own })} realMoney store={store} />)
    expect(form(legacy)).toContain('引擎版本旧，不支持这几项')
    expect(form(legacy)).not.toContain('aria-label="最长持仓分钟数"')
    expect(form(none)).toContain('aria-label="最长持仓分钟数"')
  })

  it('按成交额挑品种：默认关、不发；开了把实例自己的品种并进候选，拼成引擎的写法', () => {
    const own = ['BTC-USDT-SWAP.OKX']
    const off = exitDraftOf(undefined)
    expect(off.volumeTop.on).toBe(false)
    expect(parseExitDraft(off, own).values.volumeTop).toBeNull()
    const on = { ...off, volumeTop: { on: true, count: '1', picked: ['ETH-USDT-SWAP.OKX'] } }
    expect(parseExitDraft(on, own).values.volumeTop).toBe('1:BTC-USDT-SWAP.OKX,ETH-USDT-SWAP.OKX')
    for (const count of ['', '0', '3']) {
      const bad = parseExitDraft({ ...on, volumeTop: { ...on.volumeTop, count } }, own)
      expect([bad.values.volumeTop, Object.keys(bad.errors)]).toEqual([null, ['volumeTop']])
    }
  })

  it('按成交额挑品种：没动过不算改，关掉是撤掉；旧引擎不发；卡上写前几名', () => {
    const set = { ...none, volumeTop: '1:ETH-USDT-SWAP.OKX,SOL-USDT-SWAP.OKX' }
    const own = ['BTC-USDT-SWAP.OKX']
    expect(changedExits(exitDraftOf(set), set, own)).toEqual({})
    const closed = { ...exitDraftOf(set), volumeTop: { on: false, count: '', picked: [] } }
    expect(changedExits(closed, set, own)).toEqual({ volumeTop: null })
    const opened = { ...exitDraftOf(none), volumeTop: { on: true, count: '1', picked: [] } }
    expect(changedExits(opened, none, own)).toEqual({})
    expect(exitSummary(set)).toEqual(['只在成交额前 1 名开新仓（候选 2 个）'])
  })

  it('按成交额挑品种：默认没勾；只对 OKX 永续给，旧引擎直说', () => {
    const form = (patch: Partial<EngineInstance>) =>
      render(<InstanceLimitsForm instance={instance(patch)} realMoney store={store} />)
    const html = form({ ownLimits: { ...none, volumeTop: null } })
    expect(html).toContain('按成交额挑品种')
    expect(html).not.toContain('只在前几名开新仓')
    expect(form({ ownLimits: { ...none, volumeTop: null }, symbols: ['BTCUSDT-PERP.BINANCE'] })).not.toContain(
      '按成交额挑品种',
    )
    expect(form({ ownLimits: none })).toContain('不支持这几项：按成交额挑品种')
  })

  it('旧引擎的限额表单不给回撤线；要求过、引擎没有的线才给「不设」', () => {
    const own = { maxNotional: '1000', maxPositionNotional: '2000', drawdownStop: null }
    const gaps = [{ field: 'drawdownStop' as const, required: '100', actual: null }]
    const form = (row: EngineInstance) =>
      render(<InstanceLimitsForm instance={row} realMoney store={store} gaps={gaps} />)
    const old = form(instance({ ownLimits: own }))
    expect(old).not.toContain('aria-label="回撤线"')
    expect(old).not.toContain('回撤线不设')
    expect(form(instance({ ownLimits: own, drawdown: null }))).toContain('回撤线不设')
  })

  it('两项一起撤的待生效并成一行', () => {
    const pending = (field: 'maxConsecutiveLosses' | 'lossPauseMinutes') => ({
      field,
      value: null,
      confirmableAt: 0,
      expiresAt: 3600_000,
    })
    const row = instance({ limitsPending: [pending('maxConsecutiveLosses'), pending('lossPauseMinutes')] })
    const html = status(row, undefined, 1)
    expect(html.match(/确认放宽<\/button>/g)).toHaveLength(1)
    expect(html).toContain('连亏几笔后暂停和连亏暂停分钟数')
  })

  it('出场实时状态：倒计时、没设与开仓时间不明分开说；旧引擎什么都不写；不支持分批止盈的不给填', () => {
    const hold = (maxHoldUntil: number | null) => [
      { instrumentId: 'BTC-USDT-SWAP.OKX', maxHoldUntil, takeProfitDone: 1 },
    ]
    const limits = { ...none, maxHoldMinutes: '240', takeProfitSteps: '0.05:0.5,0.1:0.5' }
    const live = status(instance({ consecutiveLosses: 2, holdings: hold(90 * 60_000) }), strategy({ limits }))
    expect(live).toContain('现在连亏 2 笔')
    expect(live).toContain('还有 1 小时 30 分钟 到最长持仓时间')
    expect(live).toContain('走过 1 档，共 2 档')
    expect(status(instance({ holdings: hold(null) }), strategy({ limits }))).toContain('开仓时间不明')
    expect(status(instance({ holdings: hold(null) }), strategy({ limits: none }))).toContain('没设最长持仓时间')
    const old = status(instance(), strategy({ limits }))
    expect(old).not.toContain('现在连亏')
    expect(old).not.toContain('开仓时间不明')
    const form = render(
      <InstanceLimitsForm
        instance={instance({ ownLimits: none, takeProfitSupported: false })}
        realMoney
        store={store}
      />,
    )
    expect(form).toContain('这个策略不支持分批止盈')
    expect(form).not.toContain('第 1 档盈利')
  })

  it('本来就不设的写法不同、不标黄；没有另一句「这个策略没有止损」', () => {
    const noStop = [{ instrumentId: 'BTC-USDT-SWAP.OKX', reason: '没设回撤线', byDesign: true }]
    const html = status(instance({ noStop }), strategy({ placesStop: false }))
    expect(html).toContain('BTC-USDT-SWAP.OKX：这个策略本来就不设场上止损，没设回撤线')
    expect(html).not.toContain('这个策略没有止损')
    expect(html).not.toMatch(/is-warn">[^<]*本来就不设/)
  })

  it('没挂保护止损的品种照引擎原因写；空数组和旧引擎什么都不写', () => {
    const reason = '持仓里没有本策略委托号成交的数量'
    const line = `BTC-USDT-SWAP.OKX：没挂场上保护止损，${reason}`
    const row = instance({ noStop: [{ instrumentId: 'BTC-USDT-SWAP.OKX', reason, byDesign: false }] })
    expect(status(row, strategy())).toContain(line)
    for (const quiet of [instance({ noStop: [] }), instance()]) {
      expect(status(quiet, strategy())).not.toContain('止损')
    }
  })
})

describe('启动时的回撤线', () => {
  const caps = { maxNotional: '1', maxPositionNotional: '2', drawdownStop: '1500' }
  const suggested = { ...caps, maxPositionQuantity: '3', minEquity: null }
  const gate = (patch: object = {}) => ({
    warnPct: '10',
    stopPct: '15',
    missing: [] as string[],
    status: 'ok' as const,
    drawdownPct: null,
    peakEquity: null,
    equity: '10000',
    currency: 'USDT',
    at: null,
    ...patch,
  })
  const carrying = (stop: string | null, currency = 'USDT', state: EngineInstance['state'] = 'running') =>
    instance({ state, drawdown: { stop, currency, peakPnl: null, pnl: null, tripped: false, reason: null } })

  it('建议值预填回撤线；权益读不到或没有建议就不填', () => {
    const empty = { maxNotional: '', maxPositionNotional: '', drawdownStop: '' }
    const filled = (preview: Parameters<typeof suggestedCaps>[0]) => fillSuggested(empty, [], suggestedCaps(preview))
    expect(filled({ equity: '10000', suggested }).drawdownStop).toBe('1500')
    expect(filled({ equity: null, suggested })).toEqual({ ...caps, drawdownStop: '' })
    expect(filled({ equity: '10000', suggested: null }).drawdownStop).toBe('')
    expect(filled(null).drawdownStop).toBe('')
  })

  it('账户总回撤线：开着、没开、读不出分得开', () => {
    expect(accountLine(gate())).toEqual({ kind: 'on', warnPct: '10', stopPct: '15', stopped: false })
    const unset = { warnPct: null, stopPct: null, status: 'unknown', missing: ['没配'] }
    expect(accountLine(gate(unset))).toEqual({ kind: 'off', reasons: ['没配'] })
    const noEquity = { status: 'unknown', missing: ['没权益'] }
    expect(accountLine(gate(noEquity))).toEqual({ kind: 'idle', stopPct: '15', reasons: ['没权益'] })
    // 到线之后权益又读不到：仍在拦加仓，不能说成没有这条线
    const stopped = { kind: 'on', warnPct: '10', stopPct: '15', stopped: true }
    expect(accountLine(gate({ status: 'stopped' }))).toEqual(stopped)
    expect(accountLine(gate({ status: 'stopped', missing: ['没权益'] }))).toEqual(stopped)
    expect(accountStopOf(gate({ status: 'stopped', missing: ['没权益'] }))).toBe('15')
    expect(accountStopOf(gate({ status: 'unknown', missing: ['没权益'] }))).toBeNull()
    expect(accountLine(undefined)).toEqual({ kind: 'unknown' })
    expect(accountLine(gate({ status: 'unknown' }))).toEqual({ kind: 'unknown' })
    expect(accountLine(gate({ status: undefined }))).toEqual({ kind: 'unknown' })
    expect(accountLine(gate({ stopPct: null, missing: [UNREADABLE_GATE] }))).toEqual({ kind: 'unknown' })
  })

  it('合计只加同一币种、没停的实例；算不出就不猜', () => {
    expect(lineSum([carrying(null), carrying('5', 'USDT', 'stopped')], '1', 'USDT')).toBeNull()
    expect(lineSum([carrying('1000.5'), carrying('200')], '1500', 'USDT')).toEqual({ total: '2700.5' })
    expect(lineSum([carrying('1000', 'USD')], '1500', 'USDT')).toEqual({ total: null })
    expect(lineSum([carrying('1000')], '1500', null)).toEqual({ total: null })
    expect(equityShare('2700', '10000')).toBe(27)
    expect(equityShare('2700', null)).toBeNull()
  })

  const notes = (patch: Partial<Parameters<typeof AccountLineNotes>[0]> = {}) =>
    render(
      <AccountLineNotes gate={gate()} instances={[]} line="1500" suggested currency="USDT" equity="10000" {...patch} />,
    ).replaceAll('<!-- -->', '')

  it('写明建议值合多少、总线开没开', () => {
    expect(notes()).toContain('建议值，可改：1500 USDT，账户权益的 15%')
    expect(notes()).toContain('10% 警戒、15% 停止加仓')
    expect(notes({ gate: gate({ stopPct: null, missing: ['没配'] }) })).toContain('账户没有总回撤线')
    expect(notes({ gate: gate({ status: 'unknown', missing: ['没权益'] }) })).toContain('眼下没在起作用')
    const stopped = notes({ gate: gate({ status: 'stopped', missing: ['没权益'] }) })
    expect(stopped).toContain('已经到了：引擎停止加仓')
    expect(stopped).not.toContain('账户没有总回撤线')
    expect(notes({ gate: gate({ missing: ['执行模式 replay 没有实时回撤闸'] }) })).not.toContain('katana.toml')
    expect(notes({ gate: undefined })).toContain('不能确认账户有没有总回撤线')
  })

  it('合计超过账户总回撤线时提醒，不超过不提', () => {
    const html = notes({ instances: [carrying('1000')] })
    expect(html).toContain('各实例回撤线合计 2500 USDT，账户权益的 25%')
    expect(html).toContain('超过了账户总回撤线')
    expect(notes({ instances: [carrying('0')], line: '100' })).not.toContain('超过了账户总回撤线')
    expect(notes({ instances: [carrying('1000', 'USD')] })).toContain('算不出合计')
  })

  it('「限额」表单不代填回撤线：已有实例没设线，打开是空的', () => {
    for (const state of ['running', 'needs_setup'] as const) {
      const html = render(
        <InstanceLimitsForm
          instance={instance({
            state,
            ownLimits: { maxNotional: '100', maxPositionNotional: '200', drawdownStop: null },
            drawdown: null,
          })}
          realMoney={false}
          store={store}
        />,
      )
      const input = html.match(/<input[^>]*aria-label="回撤线"[^>]*>/)![0]
      expect(input).toContain('value=""')
    }
  })
})
