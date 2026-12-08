// SPDX-License-Identifier: AGPL-3.0-only
import { applyAlertAction, type AlertScript } from '@katanaview/alerts'
import type { Drawing } from '@katanaview/chart'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { parseScript } from '../../analysis/script/definition'
import { RSI_SCRIPT } from '../../analysis/script/golden-scripts'
import { activateLocale } from '../../i18n/i18n'
import { alertDrawingOf, alertScriptOf, draftOf, emptyForm, emptyRule, type AlertForm } from './alert-draft'

beforeAll(() => activateLocale('zh-CN'))

const NOW = Date.UTC(2026, 10, 15, 8)
const SCRIPT: AlertScript = { name: 'RSI', wasm: 'AGFzbQ==', inputs: [14], outputs: ['RSI'], markers: [] }
const resolved = { scripts: new Map([['s1', SCRIPT]]), drawings: new Map(), watchlists: [] }
const point = (time: number, price: number) => ({ time, price })
const drawing = (kind: string, points: { time: number; price: number }[]) =>
  ({ id: 'd', kind, points }) as unknown as Drawing

describe('建告警表单', () => {
  it('指标上穿一个数：带周期、触发、名字、消息、渠道；服务那边的校验也过', () => {
    const form: AlertForm = {
      ...emptyForm('BTCUSDT-PERP.OKX'),
      rules: [
        {
          ...emptyRule(),
          subject: { kind: 'plot', script: 's1', output: 0 },
          target: { kind: 'value', value: '70', upper: '' },
        },
      ],
      repeat: 'close',
      name: '{{ticker}} RSI 过 70',
      message: '{{ticker}} RSI={{plot_0}}',
      to: ['d00000001'],
    }
    const draft = draftOf(form, resolved, NOW)
    expect(draft).toMatchObject({
      symbol: 'BTCUSDT-PERP.OKX',
      condition: 'above',
      price: 70,
      subject: { kind: 'plot', script: SCRIPT, output: 0 },
      interval: 'M1',
      repeat: 'close',
      to: ['d00000001'],
    })
    if (typeof draft === 'string') throw new Error(draft)
    const outcome = applyAlertAction({ alerts: [], log: [] }, { type: 'create', ...draft }, NOW, () => 'a1')
    expect(outcome.result.ok).toBe(true)
  })

  it('缺东西说清缺什么：没填数、没编好的脚本、到期在过去、自选是空的', () => {
    expect(draftOf(emptyForm('X.SIM'), resolved, NOW)).toBe('要填一个数')
    const plot = { ...emptyRule(), subject: { kind: 'plot', script: 'nope', output: 0 } } as const
    expect(draftOf({ ...emptyForm('X.SIM'), rules: [plot] }, resolved, NOW)).toBe('脚本还没编译好')
    const valued = { ...emptyRule(), target: { kind: 'value', value: '1', upper: '' } } as const
    expect(
      draftOf({ ...emptyForm('X.SIM'), rules: [valued], expiry: 'at', expiresAt: '2020-01-01T00:00' }, resolved, NOW),
    ).toBe('到期时刻要在现在之后')
    expect(
      draftOf(
        { ...emptyForm(), scope: 'watchlist', watchlist: 'w', rules: [valued] },
        { ...resolved, watchlists: [{ id: 'w', name: '空的', items: [], sort: null }] },
        NOW,
      ),
    ).toBe('这张自选里没有品种')
  })

  it('自选告警与多条件', () => {
    const valued = { ...emptyRule(), condition: 'greater', target: { kind: 'value', value: '1', upper: '' } } as const
    const draft = draftOf(
      {
        ...emptyForm(),
        scope: 'watchlist',
        watchlist: 'w',
        rules: [valued, { ...valued, condition: 'less' }],
        join: 'or',
      },
      {
        ...resolved,
        watchlists: [
          {
            id: 'w',
            name: '主力',
            items: [
              { type: 'symbol', ref: 'A.SIM' },
              { type: 'section', id: 's', name: '节', collapsed: false },
              { type: 'symbol', ref: 'B.SIM' },
            ],
            sort: null,
          },
        ],
      },
      NOW,
    )
    expect(draft).toMatchObject({
      symbol: '主力',
      symbols: ['A.SIM', 'B.SIM'],
      also: { join: 'or', rules: [{ condition: 'less' }] },
    })
  })

  it('画线 → 告警的几何：水平线、趋势线、平行通道的平移量、矩形；别的画线不能挂', () => {
    expect(alertDrawingOf(drawing('horizontal-line', [point(0, 5)]))).toEqual({ kind: 'hline', price: 5 })
    expect(alertDrawingOf(drawing('trend-line', [point(0, 1), point(10, 2)]))).toMatchObject({ kind: 'trend' })
    expect(alertDrawingOf(drawing('parallel-channel', [point(0, 100), point(10, 110), point(5, 101)]))).toMatchObject({
      kind: 'channel',
      offset: -4,
    })
    expect(alertDrawingOf(drawing('rectangle', [point(10, 1), point(0, 3)]))).toEqual({
      kind: 'rect',
      from: 0,
      to: 10,
      top: 3,
      bottom: 1,
    })
    expect(alertDrawingOf(drawing('circle', [point(0, 1), point(1, 2)]))).toBeNull()
  })

  it('脚本 → 告警带的模块：参数是默认值，输出名照声明', () => {
    const check = parseScript(JSON.stringify(RSI_SCRIPT))
    if (!check.ok) throw new Error(check.problems[0])
    const script = alertScriptOf('RSI', check.definition, 'AGFzbQ==')
    expect(script.outputs).toEqual(check.definition.outputs.map((output) => output.title))
    expect(script.inputs.length).toBe(check.definition.inputs.length)
  })
})
