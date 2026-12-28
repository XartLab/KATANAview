// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { frameLabel } from '@katanaview/market/frames'
import { venueById } from '@katanaview/market/catalog'
import { createRemoteSource } from '@katanaview/market/wire/remote'
import { type Link } from '@katanaview/market/wire/link'
import { type SourceInfo } from '@katanaview/market/wire/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { messages as en } from '../i18n/locales/en.po'
import { messages as zh } from '../i18n/locales/zh-CN.po'
import { translateDeep, translateMessage, translateText } from '../i18n/translate-message'
import { newConnection } from './connect/connection'
import { createConnectionVault } from './connect/connection-vault'

// 本机服务与市场包给的文字是消息描述符（#1541、#1542）：前端在到达的地方按当时的界面语言翻。
// 英文断言的是英文目录里的译文，不是中文源文；中文那一组证明源文不变。

beforeEach(() => i18n.loadAndActivate({ locale: 'zh-CN', messages: zh }))
afterEach(() => i18n.loadAndActivate({ locale: 'zh-CN', messages: zh }))

const toEnglish = () => i18n.loadAndActivate({ locale: 'en', messages: en })

const info: SourceInfo = {
  id: 'sim',
  venues: ['SIM'],
  name: 'sim',
  scope: '开发与测试',
  note: '说明',
  firstTime: 0,
  state: 'ready',
  capabilities: { bars: { ok: true } },
}

/** 一条永远是断开的链路：订阅一开始就拿到「本机服务已断开」。 */
const downLink: Link = {
  open: () => ({ close() {} }) as never,
  state: () => 'down',
  onState: () => () => {},
}

/** 一条连着的链路，开通道时把服务发来的状态帧交给测试。 */
function upLink(push: (handlers: Parameters<Link['open']>[2]) => void): Link {
  return {
    open: (_op, _params, handlers) => {
      push(handlers)
      return { close() {} } as never
    },
    state: () => 'up',
    onState: () => () => {},
  }
}

describe('市场包的文字按界面语言翻', () => {
  it('周期的名字按数量写单复数：英文 1 minute / 7 minutes，中文源文不变', () => {
    toEnglish()
    expect(translateText(frameLabel('M1'))).toBe('1 minute')
    expect(translateText(frameLabel('M7'))).toBe('7 minutes')
    expect(translateText(frameLabel('H1'))).toBe('1 hour')
    expect(translateText(frameLabel('D3'))).toBe('3 days')
    i18n.loadAndActivate({ locale: 'zh-CN', messages: zh })
    expect(translateText(frameLabel('M7'))).toBe('7 分钟')
  })

  it('交易所的名字：英文是英文名，中文是中文名', () => {
    const sse = venueById('XSHG')!
    toEnglish()
    expect(translateText(sse.name)).toBe('Shanghai Stock Exchange')
    i18n.loadAndActivate({ locale: 'zh-CN', messages: zh })
    expect(translateText(sse.name)).toBe('上交所')
  })

  it('订阅的状态：链路断着，图表收到的是英文说明', () => {
    toEnglish()
    const feed = createRemoteSource(downLink, info, { translate: translateMessage }).feed!
    const seen: (string | undefined)[] = []
    feed.subscribeBars(
      { symbol: 'SIM1USDT-PERP.SIM', interval: 'M1' },
      () => {},
      (_live, message) => seen.push(message),
    )
    expect(seen).toEqual(['Local service disconnected'])
  })
})

describe('本机服务的文字按界面语言翻', () => {
  it('服务推来的状态帧里的描述符：英文，带着填进去的值', () => {
    toEnglish()
    let handlers: Parameters<Link['open']>[2] | undefined
    const feed = createRemoteSource(
      upLink((value) => (handlers = value)),
      info,
      { translate: translateMessage },
    ).feed!
    const seen: (string | undefined)[] = []
    feed.subscribeBars(
      { symbol: 'SIM1USDT-PERP.SIM', interval: 'M1' },
      () => {},
      (_live, message) => seen.push(message),
    )
    const retry = (seconds: number) => ({
      id: 'service.binance.retryIn',
      message: '{why}，{seconds} 秒后重连',
      values: { why: 'Binance connection lost', seconds },
    })
    handlers!.status(false, retry(3))
    expect(seen[0]).toBe('Binance connection lost; reconnecting in 3 seconds')
    handlers!.status(false, retry(1))
    expect(seen[1]).toBe('Binance connection lost; reconnecting in 1 second')
    // 交易所的原话是字符串，原样透传，不翻。
    handlers!.status(false, 'rate limit exceeded')
    expect(seen[2]).toBe('rate limit exceeded')
  })

  it('连接管理的拒绝原因：服务回消息描述符，表单显示英文', async () => {
    toEnglish()
    const vault = createConnectionVault({ url: 'http://127.0.0.1:1', token: 'tok' }, (() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            error: 'invalid',
            message: { id: 'service.admin.notJson', message: '请求体不是合法的 JSON' },
          }),
          { status: 400 },
        ),
      )) as unknown as typeof fetch)
    const result = await vault.save(newConnection({ id: 'c1', provider: 'okx', env: 'demo' }), {
      apiKey: 'K',
      apiSecret: 'S',
      passphrase: 'P',
    })
    expect(result).toEqual({ ok: false, error: 'invalid', message: 'The request body is not valid JSON' })
  })

  it('交易的拒绝说明（风控读数、存储原因）整批翻：嵌套的描述符也翻', () => {
    toEnglish()
    const reply = {
      ok: false,
      code: 'ledger',
      message: { id: 'service.trading.starting', message: '交易模块还在启动，稍后再试' },
    }
    const translated = translateDeep(reply)
    expect(translated).toEqual({
      ok: false,
      code: 'ledger',
      message: 'The trading module is still starting up. Try again shortly',
    })
    const spy = vi.fn()
    spy(translated.message)
    expect(spy).toHaveBeenCalledWith('The trading module is still starting up. Try again shortly')
  })
})
