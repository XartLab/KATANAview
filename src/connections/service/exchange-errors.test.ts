// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { VaultFailure } from '../connect/connection-vault'
import { binanceHint, failureHint, upstreamHint } from './exchange-errors'

// 码表映射（#1650）：口令错、签名错、环境不符、451、未知码。断言字段与句子里的关键词，句子写什么由码表决定。
beforeAll(() => activateLocale('zh-CN'))

const failure = (code: string, extra: Partial<VaultFailure> = {}): VaultFailure => ({
  ok: false,
  error: 'rejected',
  message: 'x',
  code,
  ...extra,
})

describe('failureHint', () => {
  it('口令错 50105 指向 Passphrase，写明口令是自己设的', () => {
    const hint = failureHint('okx', failure('50105', { field: 'passphrase' }))
    expect(hint?.field).toBe('passphrase')
    expect(hint?.text).toContain('Passphrase')
    expect(hint?.raw).toBeUndefined()
  })

  it('签名错 50113 指向 Secret；Key 无效 50111 指向 API Key', () => {
    expect(failureHint('okx', failure('50113'))?.field).toBe('apiSecret')
    expect(failureHint('okx', failure('50111'))?.field).toBe('apiKey')
  })

  it('密钥不存在 50119 指向 API Key', () => {
    expect(failureHint('okx', failure('50119'))?.field).toBe('apiKey')
  })

  it('环境不符 50101 指向环境，写明只连模拟交易', () => {
    const hint = failureHint('okx', failure('50101'))
    expect(hint?.field).toBe('env')
    expect(hint?.text).toContain('模拟')
  })

  it('IP 不在白名单 50110 指向网络；时间戳过期不指向任何输入', () => {
    expect(failureHint('okx', failure('50110'))?.field).toBe('network')
    expect(failureHint('okx', failure('50102'))?.field).toBeNull()
  })

  it('不认得的码：用服务给的字段，附交易所原话，不猜原因', () => {
    const hint = failureHint('okx', failure('59999', { field: 'apiKey', detail: 'Something odd' }))
    expect(hint).toMatchObject({ field: 'apiKey', raw: 'Something odd' })
    expect(hint?.text).toContain('没有通过')
  })

  it('没有错误码（保险箱、本机服务、网络）：返回 null，由调用方照原样写', () => {
    expect(failureHint('okx', { ok: false, error: 'network', message: 'x' })).toBeNull()
  })
})

describe('binanceHint', () => {
  it('451 是地区限制，指向网络，并给出路', () => {
    const hint = binanceHint(451)
    expect(hint?.field).toBe('network')
    expect(hint?.text).toContain('换一个网络')
  })
  it('别的状态不认', () => {
    expect(binanceHint(500)).toBeNull()
  })
})

describe('upstreamHint（数据源请求被拒，#1670）', () => {
  it('币安按 HTTP 状态：451 出与连接窗同一句', () => {
    expect(upstreamHint('binance', { code: 'http:451', status: 451 })).toEqual(binanceHint(451))
  })
  it('OKX 按交易所错误码，同 failureHint 的那句', () => {
    expect(upstreamHint('okx', { code: '50110' })).toMatchObject({ field: 'network' })
  })
  it('认不出的（别的状态、别的码、没有结构化原因、别的提供方）是 null，由调用方给原文', () => {
    expect(upstreamHint('binance', { code: 'http:500', status: 500 })).toBeNull()
    expect(upstreamHint('binance', { code: '-1121' })).toBeNull()
    expect(upstreamHint('okx', { code: '59999' })).toBeNull()
    expect(upstreamHint('binance', undefined)).toBeNull()
    expect(upstreamHint('sim', { code: 'http:451', status: 451 })).toBeNull()
  })
})
