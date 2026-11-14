// SPDX-License-Identifier: AGPL-3.0-only
// 组件卡 Controls · 快捷键方块。方块本体在 @katana-ui/react 的 Kbd（#1860）；Mod 按平台叫什么、组合怎么拆是应用的热键表的事。
import { Kbd } from '@katana-ui/react'
import { keyParts, keysText } from '../hotkeys/match'

/** 快捷键方块（照 OpenMarket tb-panels__key）：「Mod+Shift+H」拆成三块，Mod 按平台显示成 ⌘ 或 Ctrl。 */
export function Keys({ combo }: { combo: string }) {
  return <Kbd parts={combo === '+' ? ['+'] : keyParts(combo)} label={combo === '+' ? combo : keysText(combo)} />
}
