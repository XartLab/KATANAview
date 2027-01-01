// SPDX-License-Identifier: AGPL-3.0-only
// 按下就取快照。等拖到输入框，十字线已离开原来的 K 线，虚拟表格的行也可能已经换了。
type Snapshot = (event: Event) => string | null
const sources = new WeakMap<EventTarget, Snapshot>()

export function registerDragSource(root: EventTarget, snapshot: Snapshot) {
  sources.set(root, snapshot)
  return () => {
    sources.delete(root)
  }
}

export function dragSnapshot(event: Event): string | null {
  for (const element of event.composedPath()) {
    const snapshot = sources.get(element)
    if (snapshot) return snapshot(event)
  }
  return null
}
