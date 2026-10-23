// SPDX-License-Identifier: AGPL-3.0-only

/**
 * 被省略号截断的文字，悬停时给出全文（WCAG 1.4.12 文字间距，#572，审计 #470 的 P-10）：
 * 用户加大字距、行距后，标签、品种名、表格单元更容易被截；读屏读的是 DOM 里的全文不受影响，看屏幕的人靠这条提示读到被截的部分。
 * 全应用共用这一处：鼠标进入任何元素时，从它往上找最近的 `text-overflow: ellipsis`（或行数截断）盒子，
 * 被截了且自己没有 title，就把它的文字写成 title；之后变宽不再被截，就撤掉我们写的 title。
 * 自己带了 title 的（带了更精确的全文）一律不动。图例的值也走这里。
 */

const MARK = 'data-truncation-title'
/** 从鼠标所在元素往上最多找几层：文字盒子外面套了粗体、徽标之类的包装。 */
const DEPTH = 6

function clipsText(el: HTMLElement): boolean {
  const style = getComputedStyle(el)
  if (style.textOverflow === 'ellipsis') return true
  const clamp = style.getPropertyValue('-webkit-line-clamp')
  return clamp !== '' && clamp !== 'none'
}

function isTruncated(el: HTMLElement): boolean {
  return el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight
}

function syncTitle(el: HTMLElement) {
  const ours = el.hasAttribute(MARK)
  if (el.title !== '' && !ours) return
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
  if (isTruncated(el) && text !== '') {
    el.title = text
    el.setAttribute(MARK, '')
  } else if (ours) {
    el.removeAttribute('title')
    el.removeAttribute(MARK)
  }
}

export function installTruncationTitles(doc: Document = document): () => void {
  const onOver = (event: MouseEvent) => {
    let el = event.target instanceof HTMLElement ? event.target : null
    for (let depth = 0; el && depth < DEPTH; depth++, el = el.parentElement) {
      if (clipsText(el)) {
        syncTitle(el)
        return
      }
    }
  }
  doc.addEventListener('mouseover', onOver)
  return () => doc.removeEventListener('mouseover', onOver)
}
