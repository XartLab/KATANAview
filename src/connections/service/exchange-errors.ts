// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import type { Upstream } from '@katanaview/market/wire/protocol'
import type { FailureField, VaultFailure } from '../connect/connection-vault'

// 交易所的错误按排障清单写成一句话，并指到出错的输入（#1650，规格 #1648 实现决定 4；清单的做法参照 Wick Hunter、CryptoCopy、
// TradingView IB 帮助页，2026-11-07 读）：服务把交易所的错误映射成错误码与字段（packages/service/src/exchanges/okx/account/rest.ts 的 failureField），
// 这里按码出一句话；码不在表里的不猜，给一句通用的话，把交易所的原话折叠在下面。
//
// 码表出处与核对状态（读取日期 2026-11-07）：
// - 已核对（OKX 自家文档 web3.okx.com/onchainos/dev-docs/data/error「Authentication」表，与 OKX v5 同一套 501xx 码）：50100 API 被冻结、50102 请求时间戳过期、50105 OK-ACCESS-PASSPHRASE 不正确、50110 IP 不在 APIKey 绑定名单、50111 无效的 OK-ACCESS-KEY、50113 无效的签名。
// - 第三方佐证（github.com/pyted/okx/issues/1 转抄的 OKX 码表）：50101「APIKey 与当前环境不匹配」。
// - 第三方佐证（vataga-trading.github.io OKX 错误页）：50119「API key doesn't exist」。
// - 仍待核对：50030 与 600xx（WebSocket 登录）各码。
// - 50105 口令不对另有 cointech2u 帮助页「Error Code: 50105」相互印证（2026-11-07 读：口令区分大小写，忘了就删旧 key 重建）。
// - 币安 451：HTTP 451「Service unavailable from a restricted location」，币安官方开发者论坛的回复（dev.binance.vision「Socket error: HTTP 1.1.451」，
//   2026-11-07 读）说因所在地区受限；官方 REST 文档的页面这次没读到，待核对。
// 提示不含任何密钥内容；原话由服务脱敏后才给出来。

export type ExchangeHint = {
  /** 指向哪一处；null 是指不到某一个输入（本机时间、权限）。 */
  field: FailureField | null
  /** 一句话：哪里不对、怎么办。 */
  text: string
  /** 码不在表里时，交易所的原话（界面折叠着给）。 */
  raw?: string
}

/** 币安的 HTTP 状态也按码查：451 是地区限制。 */
export function binanceHint(status: number): ExchangeHint | null {
  if (status === 451)
    return {
      field: 'network',
      text: t`币安不允许这个网络所在的地区访问（HTTP 451）：换一个网络，或改用别的行情源。`,
    }
  return null
}

/** 签名接口回的错误码（binance/account/rest.ts 分类用的同一批）。 */
function binanceKeyHint(code: string): Omit<ExchangeHint, 'raw'> | null {
  switch (code) {
    case '-2008':
    case '-2014':
      return {
        field: 'apiKey',
        text: t`API Key 不对：到币安的 API 管理页重新复制，模拟盘的 Key 要在模拟盘（Demo Trading）里建。`,
      }
    case '-1022':
      return {
        field: 'apiSecret',
        text: t`Secret 不对（签名没通过）：重新复制 Secret Key，币安只在建 Key 时显示一次。只支持「系统生成（HMAC）」的 Key。`,
      }
    case '-2015':
      return {
        field: 'apiKey',
        text: t`币安不认这把 Key，它没说是哪一条：Key 抄错了、「模拟账户」这个勾不对、这台电脑的 IP 不在白名单，或者没勾「读取」。`,
      }
    case '-1021':
      return { field: null, text: t`本机时间和币安差得太多：校准系统时间后再试。` }
    default:
      return null
  }
}

/** 几家的错误码各查各的表；没有表的回 null。 */
function keyHint(provider: string, code: string): Omit<ExchangeHint, 'raw'> | null {
  if (provider === 'okx') return okxHint(code)
  return provider === 'binance' ? binanceKeyHint(code) : null
}

function okxHint(code: string): Omit<ExchangeHint, 'raw'> | null {
  switch (code) {
    case '50111':
    case '50119':
    case '60005':
      return { field: 'apiKey', text: t`API Key 不对：到 OKX 的 API 管理页重新复制，注意别多复制或少复制字符。` }
    case '50113':
    case '60007':
    case '60022':
      return { field: 'apiSecret', text: t`Secret 不对（签名没通过）：重新复制 Secret，OKX 只在建 API 时显示一次。` }
    case '50105':
    case '60024':
      return {
        field: 'passphrase',
        text: t`Passphrase 不对：这是你建 API 时自己设的口令，OKX 不显示，区分大小写。忘了就在 OKX 重建一把。`,
      }
    case '50101':
      return {
        field: 'env',
        text: t`这把 Key 和「模拟账户」这个勾对不上：换一下这个勾再试。`,
      }
    case '50110':
      return {
        field: 'network',
        text: t`这台电脑的 IP 不在这把密钥的白名单里：到 OKX 的 API 管理页把它加上，或换一把没有绑定 IP 的。`,
      }
    case '50102':
    case '60006':
      return { field: null, text: t`本机时间和 OKX 差得太多：校准系统时间后再试。` }
    case '50030':
      return { field: null, text: t`这把密钥的权限不够：到 OKX 的 API 管理页给它「读取」权限（不要给提现）。` }
    case '50100':
      return { field: null, text: t`这把 API 被 OKX 冻结了：到 OKX 的 API 管理页查看，或重建一把。` }
    default:
      return null
  }
}

/**
 * 保存 / 验证失败时怎么对用户说。服务回了交易所的错误码就按码；码不认得，给通用的一句并附上交易所的原话；
 * 不是交易所拒的（保险箱、本机服务、没拿到响应）返回 null，由调用方照原有的说法写。
 */
export function failureHint(provider: string, failure: VaultFailure): ExchangeHint | null {
  if (failure.code === undefined) return null
  // Alpaca 的服务端已经按失败的种类写好了整句话（密钥不对、环境不符、没有行情权限），不再套交易所的通用话。
  if (provider === 'alpaca' || provider === 'bit') return null
  const known = keyHint(provider, failure.code)
  if (known) return known
  return {
    field: failure.field ?? null,
    text: t`交易所没有通过这把密钥，这个错误码还没收进排障清单。下面是交易所的原话。`,
    ...(failure.detail ? { raw: failure.detail } : {}),
  }
}

/**
 * 数据源请求（品种目录这类）被交易所拒时怎么对用户说（#1670）：服务随错误带上游的结构化原因（wire 的 Upstream），按它出话，不解析 message。
 * 币安按 HTTP 状态（binanceHint）；别家按交易所错误码（同 failureHint）。认不出的返回 null，调用方显示服务给的原文。
 */
export function upstreamHint(provider: string, upstream: Upstream | undefined): ExchangeHint | null {
  if (!upstream) return null
  if (provider === 'binance') return upstream.status === undefined ? null : binanceHint(upstream.status)
  return upstream.code === undefined ? null : keyHint(provider, upstream.code)
}
