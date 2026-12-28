// SPDX-License-Identifier: AGPL-3.0-only
import { RollingText } from '../../ui/RollingText'

/**
 * 拖着看的时候数字逐位滚，跟着最新走时直接换（数据刷新不加装饰动效）。
 * 不靠切 RollingText 的 animate：它在 animate 后面才调 hook，中途切换会让整格报错（XartLab/KatanaUI）。
 */
export function PulledNumber({ text, value, pulled }: { text: string; value: number; pulled: boolean }) {
  return pulled ? <RollingText text={text} value={value} animate resize /> : <span>{text}</span>
}
