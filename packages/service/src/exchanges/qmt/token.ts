// SPDX-License-Identifier: AGPL-3.0-only
// 下单授权令牌的签发（网关经 qmt 场所对每条下单、撤单签一个）；验的一侧是桥的 auth.py，两边逐字节一致，
// bridges/qmt/tests 与 token.test.ts 用同一组向量守着。格式与动机见 auth.py 的文件头。

import { createHash, createHmac, randomBytes } from 'node:crypto'

const KEY_LABEL = 'katana-qmt-order-v1'

/** 令牌有效期（毫秒）：签发后立刻发出，30 秒远大于局域网往返；桥最长认 60 秒（auth.py 的 MAX_TTL_MS）。 */
export const TOKEN_TTL_MS = 30_000
/** 桥容两边的钟差多少（auth.py 的 SKEW_MS）：过期以后这么久之内还认。 */
const SKEW_MS = 5_000
/** 一个下单命令发出去以后，桥最晚多久还可能收下它；再晚令牌就过期，桥不碰 QMT。 */
export const LANDS_MS = TOKEN_TTL_MS + SKEW_MS

export type SignedCommand =
  | { op: 'order'; code: string; side: 'buy' | 'sell'; qty: number; price: string; remark: string }
  | { op: 'cancel'; order_id: string }

const fieldsOf = (command: SignedCommand): string =>
  command.op === 'order'
    ? ['order', command.code, command.side, command.qty, command.price, command.remark].join('|')
    : ['cancel', command.order_id].join('|')

/** 按桥的时钟（nowMs 是估出来的桥时间）签；nonce 可注入（测试向量）。 */
export function signCommand(
  secret: string,
  command: SignedCommand,
  nowMs: number,
  options: { ttlMs?: number; nonce?: string } = {},
): string {
  const key = createHash('sha256').update(`${KEY_LABEL}${secret}`).digest()
  const nonce = options.nonce ?? randomBytes(12).toString('hex')
  const iat = Math.round(nowMs)
  const exp = iat + (options.ttlMs ?? TOKEN_TTL_MS)
  const mac = createHmac('sha256', key)
    .update(`${fieldsOf(command)}|${nonce}|${iat}|${exp}`)
    .digest('hex')
  return `v1.${nonce}.${iat}.${exp}.${mac}`
}
