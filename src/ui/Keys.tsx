// SPDX-License-Identifier: AGPL-3.0-only
// 组件卡 Controls · 快捷键方块。外观是卡上的皮肤（ui.css）。
import { keyParts, keysText } from '../hotkeys/match'

/** 快捷键方块（照 OpenMarket tb-panels__key）：「Mod+Shift+H」拆成三块，Mod 按平台显示成 ⌘ 或 Ctrl。 */
export function Keys({ combo }: { combo: string }) {
  const parts = combo === '+' ? ['+'] : keyParts(combo)
  return (
    <span className="k-keys" aria-label={combo === '+' ? combo : keysText(combo)}>
      {parts.map((key, index) => (
        <kbd className="k-kbd" key={index}>
          {key}
        </kbd>
      ))}
    </span>
  )
}
