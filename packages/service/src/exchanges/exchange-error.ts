// SPDX-License-Identifier: AGPL-3.0-only
// 交易所请求失败的共用样子：各家把自己的错误码归到这几类，管理器、场所和界面只认类。
import type { Message, Text } from '@katanaview/market/wire/message'

export type FailureCategory =
  /** 密钥本身不对（无效、签名错）。 */
  | 'rejected'
  | 'permission'
  | 'clock_skew'
  | 'ip_not_allowed'
  | 'env_mismatch'
  /** 没拿到交易所的回答。 */
  | 'network'
  | 'other'

export type FailureField = 'apiKey' | 'apiSecret'

export class ExchangeError extends Error {
  readonly category: FailureCategory
  /** 交易所的错误码；没有就是我们自己的标识。 */
  readonly code: string
  /** 交易所的原话，已去掉密钥片段；不是交易所回的没有。 */
  readonly raw: string | undefined
  readonly field: FailureField | null
  constructor(
    category: FailureCategory,
    code: string,
    message: string,
    extra: { raw?: string; field?: FailureField | null } = {},
  ) {
    super(message)
    this.name = 'ExchangeError'
    this.category = category
    this.code = code
    this.raw = extra.raw
    this.field = extra.field ?? null
  }
  /** 换了密钥或改了交易所那边的设置才会好：别再重试。 */
  get final(): boolean {
    return ['rejected', 'permission', 'ip_not_allowed', 'env_mismatch'].includes(this.category)
  }
}

export const asExchangeError = (error: unknown): ExchangeError =>
  error instanceof ExchangeError ? error : new ExchangeError('other', 'unknown', '请求失败')

/** 每一类失败给人看的话；exchange 是交易所的名字。 */
export function describeFailure(error: ExchangeError, exchange: Text): Message {
  const detail = error.raw ?? error.message
  const values = { exchange, detail }
  switch (error.category) {
    case 'rejected':
      return /*i18n*/ { id: 'service.exchange.failure.rejected', message: '{exchange}拒绝了这把密钥：{detail}', values }
    case 'permission':
      return /*i18n*/ {
        id: 'service.exchange.failure.permission',
        message: '这把密钥的权限不够：{detail}。到{exchange}的 API 管理里给它「读取」权限',
        values,
      }
    case 'clock_skew':
      return /*i18n*/ {
        id: 'service.exchange.failure.clockSkew',
        message: '本机时间和{exchange}对不上：请校准系统时间后再试。{detail}',
        values,
      }
    case 'ip_not_allowed':
      return /*i18n*/ {
        id: 'service.exchange.failure.ipNotAllowed',
        message: '这台机器的 IP 不在这把密钥的白名单里：到{exchange}的 API 管理里把它加上。{detail}',
        values,
      }
    case 'env_mismatch':
      return /*i18n*/ {
        id: 'service.exchange.failure.envMismatch',
        message: '这把密钥和选的环境不符：换一下「实盘 / 模拟」再试。{detail}',
        values,
      }
    case 'network':
      return /*i18n*/ {
        id: 'service.exchange.failure.network',
        message: '没连上{exchange}：{detail}。检查网络后再试',
        values,
      }
    case 'other':
      return /*i18n*/ { id: 'service.exchange.failure.other', message: '{exchange}没有通过验证：{detail}', values }
  }
}
