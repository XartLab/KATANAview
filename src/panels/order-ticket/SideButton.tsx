// SPDX-License-Identifier: AGPL-3.0-only
import type { Side } from '@katanaview/ledger'
import { Button } from '../../ui/Button'

// 下单钮（照 OKX 网页下单区底部并排的「开多 / 开空」）：方向色、第一行写方向与数量的白话（「开多 0.01 BTC」），第二行价与类型，
// 下面一行小字是这一边的估算（保证金 · 可开 · 预估强平价，平仓页是可平）。不能下时置灰，原因写在小字里，不靠悬停。

export function SideButton({
  side,
  main,
  sub,
  summary,
  blocked,
  busy,
  onClick,
}: {
  side: Side
  main: string
  sub: string
  /** 估算小字；算不出的项由调用方写「—」。 */
  summary: string
  /** 这一边下不了的原因（错边的止盈止损、没有可平的仓位、超过可平）；有它按钮置灰。 */
  blocked: string | null
  busy: boolean
  onClick: () => void
}) {
  return (
    <div className={`kc-ot-go is-${side}`}>
      <Button className={`kc-ot-submit is-${side}`} disabled={busy || blocked !== null} onClick={onClick}>
        <span className="kc-ot-submit-main">{main}</span>
        <span className="kc-ot-submit-sub">{sub}</span>
      </Button>
      <p className={`kc-ot-go-note${blocked === null ? '' : ' is-blocked'}`}>{blocked ?? summary}</p>
    </div>
  )
}
