// SPDX-License-Identifier: AGPL-3.0-only
import { Cluster, Led, type LedState } from '@katana-ui/react'

/** 文字的取值映到灯：只认 light 自己列的键（数据里出现 constructor、toString 也不从原型上取到函数当状态）；没列的熄。 */
export const lightOf = (light: Readonly<Record<string, LedState>>, text: string): LedState =>
  Object.hasOwn(light, text) ? light[text] : 'off'

/**
 * Badge 件的组件卡画法（给了 light，#669）：KatanaUI 的 Led（组件卡 StatusLED）加状态的字。
 * 卡的规则：只表达真实状态、默认熄（正常就不亮），灯必须配字；颜色只是附加，状态写在字里。
 * 读屏只读旁边的字：灯的 role="img" 与 aria-label 跟字是同一句，不藏起来就读两遍。
 */
export function StatusLight({ text, state }: { text: string; state: LedState }) {
  return (
    <Cluster className="kc-an-status" gap="space-2" align="center">
      <span aria-hidden="true">
        <Led state={state} label={text} />
      </span>
      <span>{text}</span>
    </Cluster>
  )
}
