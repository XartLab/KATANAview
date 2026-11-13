// SPDX-License-Identifier: AGPL-3.0-only
import { ChevronRight } from 'lucide-react'

/** 二级菜单触发器行尾的箭头：全应用统一用它（ChevronRight 13px，ink-300，见 ui.css 的 .k-pop-more），不再手写文字 ›。 */
export function SubmenuArrow() {
  return (
    <span className="k-pop-more" aria-hidden="true">
      <ChevronRight />
    </span>
  )
}
