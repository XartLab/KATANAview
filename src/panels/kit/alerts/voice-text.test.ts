// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertTrigger } from '@katanaview/alerts'
import { describe, expect, it } from 'vite-plus/test'
import type { InboxFacts } from '../../../connections/agent/inbox'
import { DEFAULT_VOICE_PREFS, decodeVoicePrefs, sameVoicePrefs } from './voice-prefs'
import {
  headline,
  label,
  langOfVoice,
  readDigits,
  readIntegerZh,
  readNumber,
  sentence,
  summary,
  tierOf,
  type VoiceEvent,
} from './voice-text'

const cn = (kind: string, subject: string, extra: Partial<InboxFacts> = {}, at = 1): VoiceEvent => ({
  kind: 'cn',
  id: `${kind}-${subject}-${at}`,
  at,
  facts: { ...extra, kind, subject },
})

const trigger = (patch: Partial<AlertTrigger> = {}): AlertTrigger => ({
  id: 't1',
  alert: 'a1',
  symbol: '600519.XSHG',
  at: 10,
  last: 1688.5,
  condition: 'above',
  price: 1688,
  upper: null,
  window: null,
  ...patch,
})

describe('A 股的数字读法', () => {
  it('代码逐位读：600519 是「六零零五一九」，不是六十万；英文逐个数字', () => {
    expect(readDigits('600519', 'zh')).toBe('六零零五一九')
    expect(readDigits('000001', 'zh')).toBe('零零零零零一')
    expect(readDigits('600519', 'en')).toBe('6 0 0 5 1 9')
  })

  it('整数读成中文：零、十、一百一十、一千零五、十万零五、一亿', () => {
    expect(readIntegerZh(0)).toBe('零')
    expect(readIntegerZh(10)).toBe('十')
    expect(readIntegerZh(15)).toBe('十五')
    expect(readIntegerZh(110)).toBe('一百一十')
    expect(readIntegerZh(1005)).toBe('一千零五')
    expect(readIntegerZh(1688)).toBe('一千六百八十八')
    expect(readIntegerZh(100005)).toBe('十万零五')
    expect(readIntegerZh(10010)).toBe('一万零一十')
    expect(readIntegerZh(120000)).toBe('十二万')
    expect(readIntegerZh(100000000)).toBe('一亿')
    expect(readIntegerZh(100000500)).toBe('一亿零五百')
  })

  it('价格读到给定的小数位，小数逐位读（末尾的零也念）', () => {
    expect(readNumber(1688.5, 'zh', 2)).toBe('一千六百八十八点五零')
    expect(readNumber(10, 'zh', 2)).toBe('十点零零')
    expect(readNumber(3.456, 'zh', 3)).toBe('三点四五六')
    expect(readNumber(0.5, 'zh')).toBe('零点五')
    expect(readNumber(-2.1, 'zh', 2)).toBe('负二点一零')
    expect(readNumber(1688.5, 'en', 2)).toBe('1688.50')
  })
})

describe('一条事件念成一句', () => {
  it('涨停：简称、代码逐位、事件词、价格到元（股票两位）', () => {
    const event = cn('cn.limit_up', '600519.XSHG', { name: '贵州茅台', price: 1688.5 })
    expect(sentence(event, 'zh')).toBe('贵州茅台，六零零五一九，涨停，现价一千六百八十八点五零元')
    expect(headline(event, 'zh')).toBe('贵州茅台涨停')
  })

  it('炸板、回封、快速拉升各有事件词；涨跌幅念到两位', () => {
    expect(sentence(cn('cn.limit_broken', '605990.XSHG', { name: '模拟沪主板' }), 'zh')).toBe(
      '模拟沪主板，六零五九九零，炸板',
    )
    expect(headline(cn('cn.resealed', '605990.XSHG', { name: '模拟沪主板' }), 'zh')).toBe('模拟沪主板回封')
    expect(sentence(cn('cn.rocket', '000001.XSHE', { name: '平安银行', changePercent: 5.2 }), 'zh')).toBe(
      '平安银行，零零零零零一，快速拉升，涨百分之五点二',
    )
  })

  it('ETF 给了三位小数就读三位', () => {
    const event: VoiceEvent = { ...cn('cn.rocket', '510300.XSHG', { name: '沪深300ETF', price: 4.1 }), decimals: 3 }
    expect(sentence(event, 'zh')).toContain('现价四点一零零元')
  })

  it('没有简称（名字就是代码）只念代码', () => {
    expect(sentence(cn('cn.limit_up', '600519.XSHG', { name: '600519.XSHG' }), 'zh')).toBe('六零零五一九，涨停')
  })

  it('板块异动只念板块名，不念 BK 代码', () => {
    const event = cn('cn.board', 'BK0475', { name: '银行', changePercent: 3.21 })
    expect(sentence(event, 'zh')).toBe('板块异动：银行，涨百分之三点二一')
  })

  it('英文：事件词是英文，中文简称英文语音念不出来，改念代码', () => {
    const event = cn('cn.limit_up', '600519.XSHG', { name: '贵州茅台', price: 1688.5 })
    expect(sentence(event, 'en')).toBe('6 0 0 5 1 9, hit limit up, at 1688.50 yuan')
    expect(headline(cn('cn.limit_broken', '600519.XSHG', { name: 'Kweichow Moutai' }), 'en')).toBe(
      'Kweichow Moutai broke from limit up',
    )
  })

  it('价格告警：条件与价位、现价；A 股念元，加密不带单位', () => {
    expect(sentence({ kind: 'alert', id: 'x', trigger: trigger(), name: '贵州茅台' }, 'zh')).toBe(
      '贵州茅台，六零零五一九，上穿一千六百八十八点零零元，现价一千六百八十八点五零元',
    )
    const crypto = trigger({ symbol: 'SIM1USDT-PERP.SIM', condition: 'below', price: 98765.4, last: 98760 })
    expect(sentence({ kind: 'alert', id: 'y', trigger: crypto }, 'en')).toBe(
      'SIM1USDT.P, crossed below 98765.4, last 98760',
    )
  })

  it('认不得的告警条件念「触发提醒」，不念错', () => {
    const odd = trigger({ condition: 'dayChange' as AlertTrigger['condition'] })
    expect(sentence({ kind: 'alert', id: 'z', trigger: odd }, 'zh')).toContain('触发提醒')
  })
})

describe('档与合并', () => {
  it('价格告警是要处理；涨停、炸板、回封是请知悉；快速拉升、板块、认不得的是记录', () => {
    expect(tierOf({ kind: 'alert', id: 'x', trigger: trigger() })).toBe('action')
    expect(tierOf(cn('cn.limit_up', 'a'))).toBe('notice')
    expect(tierOf(cn('cn.resealed', 'a'))).toBe('notice')
    expect(tierOf(cn('cn.rocket', 'a'))).toBe('record')
    expect(tierOf(cn('cn.board', 'a'))).toBe('record')
    expect(tierOf(cn('cn.unknown', 'a'))).toBe('record')
  })

  it('一条念整句；几条念最要紧那条的短说法加「另有 N 条」（档高的先，同档取最近的）', () => {
    const a = cn('cn.limit_up', '600519.XSHG', { name: '贵州茅台' }, 100)
    const b = cn('cn.rocket', '000001.XSHE', { name: '平安银行' }, 300)
    const c = cn('cn.limit_broken', '605990.XSHG', { name: '模拟沪主板' }, 200)
    const d = cn('cn.board', 'BK0475', { name: '银行' }, 400)
    expect(summary([], 'zh')).toBe('')
    expect(summary([a], 'zh')).toBe(sentence(a, 'zh'))
    expect(summary([a, b, c, d], 'zh')).toBe('模拟沪主板炸板，另有三条')
    expect(summary([a, b], 'en')).toBe('6 0 0 5 1 9 hit limit up, and 1 more')
    const alert: VoiceEvent = { kind: 'alert', id: 'x', trigger: trigger({ at: 1 }), name: '贵州茅台' }
    expect(summary([a, alert], 'zh')).toBe('贵州茅台上穿一千六百八十八点零零元，另有一条')
  })

  it('给人看的一行：数字照写；代码后面跟中文时空一格', () => {
    const alert: VoiceEvent = { kind: 'alert', id: 'x', trigger: trigger(), name: '贵州茅台' }
    expect(label(alert, 'zh')).toBe('贵州茅台 上穿 1688.00')
    expect(
      label(
        { kind: 'alert', id: 'y', trigger: trigger({ symbol: 'SIM1USDT-PERP.SIM', condition: 'greater', price: 2 }) },
        'zh',
      ),
    ).toBe('SIM1USDT.P 高于 2')
    expect(label(cn('cn.limit_up', '605990.XSHG', { name: '模拟沪主板' }), 'zh')).toBe('模拟沪主板 涨停')
    expect(label(cn('cn.limit_up', '600519.XSHG', { name: '贵州茅台' }), 'en')).toBe('600519 hit limit up')
    expect(label(cn('cn.board', 'BK0475', { name: '银行' }), 'zh')).toBe('板块异动：银行')
    expect(
      headline(
        { kind: 'alert', id: 'y', trigger: trigger({ symbol: 'SIM1USDT-PERP.SIM', condition: 'greater', price: 2 }) },
        'zh',
      ),
    ).toBe('SIM1USDT.P 高于二')
  })

  it('语音的语言换成句子的语言', () => {
    expect(langOfVoice('zh-CN')).toBe('zh')
    expect(langOfVoice('zh-HK')).toBe('zh')
    expect(langOfVoice('en-US')).toBe('en')
    expect(langOfVoice('ja-JP')).toBe('en')
  })
})

describe('语音播报的设置', () => {
  it('没存过是默认：关着、自动选语音、语速 1、音量 100、念要处理与请知悉', () => {
    expect(decodeVoicePrefs(null)).toEqual(DEFAULT_VOICE_PREFS)
    expect(DEFAULT_VOICE_PREFS.on).toBe(false)
  })

  it('语速夹进 0.5–2 并取一位小数，音量夹进 0–100，档按固定次序去重，空数组照存', () => {
    expect(decodeVoicePrefs({ on: true, rate: 3, volume: -5, tiers: ['record', 'action', 'record', 'x'] })).toEqual({
      ...DEFAULT_VOICE_PREFS,
      on: true,
      rate: 2,
      volume: 0,
      tiers: ['action', 'record'],
    })
    expect(decodeVoicePrefs({ rate: 1.234, tiers: [] })).toMatchObject({ rate: 1.2, tiers: [] })
    expect(decodeVoicePrefs({ rate: 'fast', tiers: 'all' })).toMatchObject({ rate: 1, tiers: ['action', 'notice'] })
    expect(sameVoicePrefs(decodeVoicePrefs({ tiers: ['notice'] }), decodeVoicePrefs({ tiers: ['notice'] }))).toBe(true)
    expect(sameVoicePrefs(DEFAULT_VOICE_PREFS, { ...DEFAULT_VOICE_PREFS, tiers: ['action'] })).toBe(false)
  })
})
