// SPDX-License-Identifier: AGPL-3.0-only

// 把连接窗里的一块滚进视野，只动离它最近的那个滚动容器（连接窗的内容区）。
// 不用 scrollIntoView：它连对话框所在的外层也一起滚，对话框的标题会被推出窗口（#3015 第二轮走查时看到的）。

/** 这一块的顶边不在容器的可见范围里（或贴着底）就滚到它的顶边，留 8px。 */
export function revealInScroller(element: HTMLElement | null) {
  if (!element) return
  let box = element.parentElement
  while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement
  if (!box) return
  const top = element.getBoundingClientRect().top - box.getBoundingClientRect().top
  // 80px：底部合计条（按钮行）大约的高度，顶边落在这一条里面也算看不见。
  if (top < 0 || top > box.clientHeight - 80) box.scrollTop += top - 8
}
