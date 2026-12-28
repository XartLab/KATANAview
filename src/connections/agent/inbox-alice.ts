// SPDX-License-Identifier: AGPL-3.0-only
import type { AliceClient, AliceReport } from './alice'
import { CHAT_IDLE_MS } from './chat-backend'
import { SOURCE_OPENALICE, type InboxInput, type InboxSource } from './inbox'

// OpenAlice 的收件箱成为 KATANA 收件箱的一个来源（#1915 第四刀）：照对话面板的节奏（闲时 1.5 秒）拉它最新的一页（AliceClient.inbox，只读），
// 新见到的报告镜像进本机服务的收件箱（key 是它的报告 id：重开页面、多个标签页都不会重复进）。已读状态记在我们这边，不写回 OpenAlice。
// 拉不到只是这一轮没拉到：不报错、不停，下一轮再来（面板的列表读的是本机服务里已经镜像过的，OpenAlice 掉线了旧的还在）。

/** 一次拉最新的多少条：跟旧的 Agent 报告格子一样的起步值（待定，没有实测）。 */
const LIMIT = 50

/** 报告第一行非空的字当标题，去掉 Markdown 标题与引用的前缀；正文是空的为空串。 */
export function reportTitle(body: string): string {
  for (const line of body.split('\n')) {
    const text = line.replace(/^\s*(?:(?:#{1,6}\s+|>)\s*)+/, '').trim()
    if (text) return text
  }
  return ''
}

/** OpenAlice 的一份报告成收件箱的一条：出处照它的（interactive 带会话 id 与所在工作区，headless 带运行 id）。 */
export function aliceReportInput(report: AliceReport): InboxInput {
  const origin = report.origin
  const kind = origin?.kind === 'interactive' || origin?.kind === 'headless' ? origin.kind : 'manual'
  const title = reportTitle(report.body)
  return {
    source: SOURCE_OPENALICE,
    key: report.id,
    ts: report.ts,
    ...(title ? { title } : {}),
    body: report.body,
    origin: {
      kind,
      ...(origin?.sessionId ? { sessionId: origin.sessionId, workspaceId: report.workspaceId } : {}),
      ...(origin?.runId ? { runId: origin.runId } : {}),
    },
  }
}

export function aliceInboxSource(client: AliceClient): InboxSource {
  return {
    id: SOURCE_OPENALICE,
    start(publish) {
      const abort = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      const seen = new Set<string>()
      const poll = async () => {
        try {
          const page = await client.inbox({ limit: LIMIT }, abort.signal)
          for (const report of page.reports) {
            if (abort.signal.aborted) return
            if (seen.has(report.id)) continue
            seen.add(report.id)
            // 没发成（本机服务没连上）下一轮再发。
            void publish(aliceReportInput(report)).then((sent) => {
              if (!sent) seen.delete(report.id)
            })
          }
        } catch {
          // 这一轮没拉到，下一轮再来。
        }
        if (!abort.signal.aborted) timer = setTimeout(() => void poll(), CHAT_IDLE_MS)
      }
      void poll()
      return () => {
        abort.abort()
        clearTimeout(timer)
      }
    },
  }
}
