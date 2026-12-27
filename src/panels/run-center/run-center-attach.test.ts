// SPDX-License-Identifier: AGPL-3.0-only
import { isLooseningBudget, sameBudget } from '@katanaview/market/wire/engine-budget'
import { TEST_BACKTEST } from '@katanaview/market/wire/engine-launch-test-support'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import {
  attachFieldError,
  chosenBudget,
  initialDraft,
  launchRecord,
  researchPrefill,
  budgetDraftOf,
  engineInstrumentFor,
  instanceActions,
  instanceNameOf,
  paramLabel,
  barCountParams,
  parseBudgetDraft,
  barHint,
  enumLabel,
  quoteCurrencyOf,
  refusedParam,
  startRefusal,
  suggestInstanceName,
} from './run-center-model'

// 挂策略的表单逻辑（k-atana attach.py）：图表品种换成引擎的品种、实例名的建议、可不填的额度、删除只给停了的实例。
// 点击路径（挂上两个、停一个、重启引擎后恢复、删掉）在真浏览器里验过，截图在 PR。

void activateLocale('zh-CN')

const INSTRUMENTS = ['BTC-USDT-SWAP.OKX', 'BTC-USDT.OKX', 'ETH-USDT-SWAP.OKX', 'ETH-USDC.OKX', '1INCH-USDT-SWAP.OKX']

describe('图表品种 → 引擎品种', () => {
  it('永续认 -PERP，现货认没有后缀的，只在引擎给的品种里找', () => {
    expect(engineInstrumentFor('BTCUSDT-PERP.OKX', INSTRUMENTS)).toBe('BTC-USDT-SWAP.OKX')
    expect(engineInstrumentFor('BTCUSDT.OKX', INSTRUMENTS)).toBe('BTC-USDT.OKX')
    expect(engineInstrumentFor('1INCHUSDT-PERP.OKX', INSTRUMENTS)).toBe('1INCH-USDT-SWAP.OKX')
    expect(engineInstrumentFor('ETHUSDC.OKX', INSTRUMENTS)).toBe('ETH-USDC.OKX')
  })

  it('别的交易所、引擎没有的、没有品种都是 null（不跨交易所猜）', () => {
    expect(engineInstrumentFor('BTCUSDT.BINANCE', INSTRUMENTS)).toBeNull()
    expect(engineInstrumentFor('SOLUSDT-PERP.OKX', INSTRUMENTS)).toBeNull()
    expect(engineInstrumentFor('ETHUSDC-PERP.OKX', INSTRUMENTS)).toBeNull()
    expect(engineInstrumentFor(null, INSTRUMENTS)).toBeNull()
  })
})

describe('实例名', () => {
  it('策略编号每段首字母 + 基础币；重了加序号；不超过 20 个字', () => {
    expect(suggestInstanceName('trend_donchian', 'BTC-USDT-SWAP.OKX', [])).toBe('td_btc')
    expect(suggestInstanceName('trend_donchian', 'BTC-USDT-SWAP.OKX', ['td_btc', 'td_btc_2'])).toBe('td_btc_3')
    expect(suggestInstanceName('funding_arb', null, [])).toBe('funding_arb')
    const long = suggestInstanceName('a_b', 'VERYLONGTOKENNAME123-USDT-SWAP.OKX', [])
    expect(long.length).toBeLessThanOrEqual(20)
    expect(long).toMatch(/^[A-Za-z0-9_]{1,20}$/)
  })

  it('实例编号里取实例名（Trend-td_btc → td_btc）', () => {
    expect(instanceNameOf('Trend-td_btc')).toBe('td_btc')
  })
})

describe('额度只剩回撤线', () => {
  it('回撤线必填；改高是放宽，改低是收紧', () => {
    expect(parseBudgetDraft(budgetDraftOf(null)).ok).toBe(false)
    expect(parseBudgetDraft({ drawdownStop: '50' })).toEqual({ ok: true, budget: { drawdownStop: '50' } })
    expect(isLooseningBudget({ drawdownStop: '50' }, { drawdownStop: '60' })).toBe(true)
    expect(isLooseningBudget({ drawdownStop: '60' }, { drawdownStop: '50' })).toBe(false)
    expect(sameBudget({ drawdownStop: '50' }, { drawdownStop: '50.0' })).toBe(true)
  })
})

describe('启动时的回撤线', () => {
  it('空着不让启动；填数或选「不设」才行', () => {
    expect(chosenBudget({ drawdownStop: ' ' }, false)).toEqual({
      ok: false,
      errors: { drawdownStop: '填一个金额，或选「不设」' },
    })
    expect(chosenBudget({ drawdownStop: '0' }, false).ok).toBe(false)
    expect(chosenBudget({ drawdownStop: '100' }, false)).toEqual({ ok: true, budget: { drawdownStop: '100' } })
    expect(chosenBudget({ drawdownStop: '100' }, true)).toEqual({ ok: true, budget: null })
  })
})

describe('删除与字段错误', () => {
  it('只有停了的、出错的实例能删', () => {
    expect(instanceActions('stopped')).toEqual(['remove'])
    expect(instanceActions('error')).toEqual(['stop', 'remove'])
    expect(instanceActions('running')).not.toContain('remove')
    expect(instanceActions('paused')).not.toContain('remove')
  })

  it('服务回的英文按字段翻成界面的话', () => {
    expect(attachFieldError('instrument', 'pick an instrument')).toBe('选一个品种')
    expect(attachFieldError('instrument', '"X" is not tradable on this engine')).toBe('引擎的品种里没有它')
    expect(attachFieldError('entry_period', 'must be >= 2')).toBe('不能小于 2')
  })
})

describe('paramLabel', () => {
  it('动量策略只有日线能按天展示，其他策略沿用目录', () => {
    expect(barCountParams('crypto_tsmom', '1-MINUTE-LAST-INTERNAL')).toBe(true)
    expect(barCountParams('crypto_tsmom', '1-DAY-LAST-INTERNAL')).toBe(false)
    expect(barCountParams('other', '1-MINUTE-LAST-INTERNAL')).toBe(false)
  })
  it('中文标题接单位，没有标题露出键名', () => {
    expect(paramLabel('risk', { title: '单笔风险', unit: 'USDT' })).toBe('单笔风险（USDT）')
    expect(paramLabel('sides', { title: '方向' })).toBe('方向')
    expect(paramLabel('bar', {})).toBe('bar')
  })
})

describe('研究移交必须和模拟执行端的目录逐项核对', () => {
  const venue = { account: 'OKX-001', exec: 'sandbox', venue: 'OKX', market: 'crypto', instruments: INSTRUMENTS }
  const [SAME, OLD, UNKNOWN] = ['aaaaaaaaaaaa', 'bbbbbbbbbbbb', 'cccccccccccc'] as const
  const strategy = {
    id: 'trend',
    name: '突破',
    version: SAME as string,
    status: 'research',
    markets: ['crypto'],
    summary: '突破就进',
    paramsSchema: { type: 'object' as const, properties: { bar: { type: 'string' as const, title: 'K 线' } } },
    instrumentParam: 'instrument',
    attachable: true,
    reason: null,
  }
  const catalog = { strategies: [strategy], venues: [venue] }
  const draft = {
    strategyId: strategy.id,
    checked: {
      version: SAME,
      declared: { summary: '突破就进', params: { bar: ['K 线', '', ''] } },
      versions: { same: [SAME], different: [OLD] },
      change: '年化不同',
    },
    instrumentId: INSTRUMENTS[0],
    symbol: 'BTCUSDT-PERP.OKX',
    params: { bar: '1-MINUTE-LAST-INTERNAL' },
    backtest: TEST_BACKTEST,
    backtestRead: () => () => {},
  }
  it('确认编号、版本、品种、参数后只给出表单初值', () => {
    expect(researchPrefill(catalog, draft, 'sandbox')).toMatchObject({
      ok: true,
      instrument: INSTRUMENTS[0],
      params: draft.params,
      differences: [],
    })
  })
  it('启动凭据写明表单里改过哪几项', () => {
    const start = initialDraft(strategy.paramsSchema, draft.params)
    expect(launchRecord(strategy.paramsSchema, draft, start)).toMatchObject({ params: draft.params, changed: {} })
    const changed = { bar: '1-HOUR-LAST-INTERNAL' }
    expect(launchRecord(strategy.paramsSchema, draft, { ...start, ...changed }).changed).toEqual(changed)
  })
  // 清单里认得出规则的只有版本号（代码指纹）：旧规则、没核对过的都要勾，核对过一样的不打扰。
  it('按引擎版本认规则：不同的说清差别，没核对过的说认不出，都算差别（#3220）', () => {
    const of = (version: string) => {
      const checked = researchPrefill({ ...catalog, strategies: [{ ...strategy, version }] }, draft, 'sandbox')
      return checked.ok ? checked.differences : null
    }
    expect(of(SAME)).toEqual([])
    expect(of(OLD)).toEqual([`引擎（版本 ${OLD}）的规则跟回测不同。年化不同。`])
    expect(of('1.0.92')).toEqual(['引擎（版本 1.0.92）的规则跟回测不同。年化不同。'])
    expect(of(UNKNOWN)).toEqual([
      `认不出引擎（版本 ${UNKNOWN}）用哪套规则，这份代码没跟回测核对过。可能不同的地方：年化不同。`,
    ])
  })
  it('引擎改了策略说明或参数的含义：算差别，写明现在和核对时各是什么', () => {
    const changed = {
      ...strategy,
      summary: '突破两次才进',
      paramsSchema: {
        type: 'object' as const,
        properties: { bar: { type: 'string' as const, title: '周期', unit: '分' } },
      },
    }
    const checked = researchPrefill({ ...catalog, strategies: [changed] }, draft, 'sandbox')
    expect(checked.ok && checked.differences).toEqual([
      '引擎改了策略说明，现在是「突破两次才进」，核对时是「突破就进」',
      '参数 bar 的说明改了，现在是「周期 · 分」，核对时是「K 线」',
    ])
  })
  it('引擎多了回测没算的参数：列出名字和默认值', () => {
    const properties = {
      ...strategy.paramsSchema.properties,
      signal: { type: 'string' as const, title: '信号', default: 'ewmac' },
    }
    const checked = researchPrefill(
      { ...catalog, strategies: [{ ...strategy, paramsSchema: { type: 'object' as const, properties } }] },
      draft,
      'sandbox',
    )
    expect(checked.ok && checked.differences).toEqual(['引擎多了参数「信号」，默认 ewmac，回测没有算它'])
  })
  it('清单里没有、挂不了、参数不认，各写各的原因和下一步', () => {
    const messageOf = (patch: object, next: object = {}) => {
      const result = researchPrefill(
        { ...catalog, strategies: [{ ...strategy, ...patch }] },
        { ...draft, ...next },
        'sandbox',
      )
      return result.ok ? '' : result.message
    }
    expect(messageOf({ id: 'other' })).toMatch(/清单里没有 trend。更新 k-atana/)
    expect(messageOf({ attachable: false, reason: '只挂 A 股' })).toMatch(/不能启动 trend：只挂 A 股。换到/)
    const refused = messageOf({}, { params: { bar: 1, lookback: 2 } })
    expect(refused).toContain('K 线填 1，要是文字')
    expect(refused).toContain('lookback填 2，这个策略没有这项参数')
    expect(refused).toContain('没有启动')
  })
  it('执行端不是模拟、合约不符、清单里没有、参数不能传递均不代选', () => {
    for (const other of [{ strategyId: 'unknown' }, { instrumentId: INSTRUMENTS[1] }, { params: { unknown: true } }]) {
      expect(researchPrefill(catalog, { ...draft, ...other }, 'sandbox').ok).toBe(false)
    }
    expect(researchPrefill(catalog, draft, 'okx-live').ok).toBe(false)
    expect(researchPrefill({ ...catalog, venues: [{ ...venue, exec: 'gateway' }] }, draft, 'sandbox').ok).toBe(false)
  })
})

describe('启动被拒和原始值', () => {
  const raw =
    'Python on_start failed: Traceback (most recent call last): File "a.py", line 1, in x raise RuntimeError(refused) RuntimeError: SOL-USDT-SWAP.OKX-1-DAY-LAST-EXTERNAL: 现在支持 4 小时及以下'

  it('原因取最后一个异常自己的话，整段留在详情', () => {
    expect(startRefusal(raw)).toEqual({
      reason: 'SOL-USDT-SWAP.OKX-1-DAY-LAST-EXTERNAL: 现在支持 4 小时及以下',
      detail: raw,
    })
    expect(startRefusal('Traceback (most recent call last): 没有结尾')?.reason).toBeNull()
    expect(startRefusal('交易已锁定')).toBeNull()
  })

  it('原因里出现了某项现在的值，就指那一项', () => {
    expect(refusedParam(startRefusal(raw)!.reason!, { lookback: '20', bar: '1-DAY-LAST-EXTERNAL' })).toBe('bar')
    expect(refusedParam('别的原因 20', { lookback: '20' })).toBeNull()
  })

  it('K 线、方向、计价币', () => {
    expect(barHint('1-DAY-LAST-EXTERNAL')).toBe('1 天一根，用交易所的 K 线')
    expect(barHint('随便')).toBeNull()
    expect(enumLabel('both')).toBe('多空都做')
    expect(enumLabel('x')).toBe('x')
    expect(quoteCurrencyOf('SOL-USDT-SWAP.OKX')).toBe('USDT')
    expect(quoteCurrencyOf('600000.XSHG')).toBeNull()
  })
})
