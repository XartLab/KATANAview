// SPDX-License-Identifier: AGPL-3.0-only
import { SequenceNav as KatanaSequenceNav } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import type { SequencePosition } from '../kit/symbol/symbol-sequence'

// 品种详情顶上的「上一只 / 下一只」（#2720，TSP W16）：左边写列表名，右边一组「‹ 第 3 / 48 只 ›」（照 TSP NavPager 把两个钮和计数放在一起）。顺序是来源列表此刻显示的顺序（kit/symbol-sequence.ts）；
// 到头停住，那一边的钮禁用（不循环）。键盘 [ 与 ] 由详情面板在自己那一格里接（SymbolDetailsBody）。
export function DetailSequenceNav({ position, onGo }: { position: SequencePosition; onGo: (symbol: string) => void }) {
  const { t } = useLingui()
  const { previous, next, index, total, name } = position
  const at = index + 1
  return (
    <KatanaSequenceNav
      name={name}
      position={at}
      total={total}
      onChange={(target) => {
        const symbol = target < at ? previous : next
        if (symbol !== null) onGo(symbol)
      }}
      labels={{
        nav: t`在「${name}」里切换品种`,
        previous: t`上一只`,
        previousHint: t`上一只（[）`,
        next: t`下一只`,
        nextHint: t`下一只（]）`,
        count: (at, total) => t`第 ${at} / ${total} 只`,
      }}
    />
  )
}
