// 组件卡 Controls · 快捷键方块。外观是卡上的皮肤（ui.css）。

/** 快捷键方块（照 OpenMarket tb-panels__key）：「Alt+Shift+H」拆成三块。 */
export function Keys({ combo }: { combo: string }) {
  const parts = combo === '+' ? ['+'] : combo.split('+')
  return (
    <span className="k-keys" aria-label={combo}>
      {parts.map((key, index) => (
        <kbd className="k-kbd" key={index}>
          {key}
        </kbd>
      ))}
    </span>
  )
}
