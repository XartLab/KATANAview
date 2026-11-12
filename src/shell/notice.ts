// SPDX-License-Identifier: AGPL-3.0-only

// 页内提示的总线（#1671 起只给「已连上」，#1803 改成通用）：发的地方不一定挂着提示组件（连接窗自己关了、连接同步在 workspace 层），
// 由外面唯一的提示组件（AlertToasts）收。不进偏好、不存记录：每条提示说的事，别处都要能再找到（顶栏状态、连接窗、待确认队列），
// 照 modern-web-guidance 的 persistent-toast-notifications（2026-11-12 读）：「Ensure that the information in the toast can be identified by other means」。
// 要人马上处理的（断线、引擎没停）不走这里，走顶栏下的横幅（IncidentBar）。

/** 样子与图标：alert 是价格告警（铃铛），success 是做成了，info 是知会一声，warn 是没做成、要人再看一眼。 */
export type NoticeTone = 'alert' | 'success' | 'info' | 'warn'

export type Notice = {
  title: string
  description?: string
  tone: NoticeTone
  /** 一直留着，等人关掉；不给就按「设置 › 告警」的时长收起。 */
  sticky?: boolean
  /** 提示里的按钮：只做界面上别处已有的操作的快捷方式（同上指南：「Controls in toasts should be used sparingly」）。 */
  action?: { label: string; run: () => void }
}

type Listener = (notice: Notice) => void
const listeners = new Set<Listener>()

export function announce(notice: Notice): void {
  for (const listener of listeners) listener(notice)
}

/** 没做成的事（连接同步失败等）：警告样子，一直留着，免得人以为改成了。 */
export const announceProblem = (text: string): void => announce({ title: text, tone: 'warn', sticky: true })

/** 订阅；返回取消订阅。 */
export function onNotice(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
