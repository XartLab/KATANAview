// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import '../styles/skip-link.css'
import { MAIN_ID } from '../workspace/pane/WorkspaceCanvas'

// 跳到主内容：WCAG 2.4.1（Bypass Blocks）的 skip link 惯例（W3C WAI 技术 G1，2026-10-22 读自 w3.org/WAI/WCAG22/Techniques/general/G1）：
// 页面里第一个可聚焦的元素，平时藏起来，键盘聚焦时才显示，回车后焦点移到主区域。
// 路由用哈希（#/w/…），所以不用 href="#id" 的原生跳转，自己移焦点。
export function SkipLink() {
  const { t } = useLingui()
  return (
    <a
      className="kc-skip-link"
      href={`#${MAIN_ID}`}
      onClick={(event) => {
        event.preventDefault()
        document.getElementById(MAIN_ID)?.focus()
      }}
    >
      {t`跳到主内容`}
    </a>
  )
}
