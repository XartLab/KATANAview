// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import {
  ALICE_IDLE_MS,
  ALICE_RETRY_MS,
  type AliceClient,
  type AliceReport,
  type AliceReportFile,
} from '../../connections/alice'

// 收件箱的实况（#662）：照对话面板的节奏拉（闲时 1.5 秒，出错 3 秒后再试），不另造推送。
// 连不上或接口报错时只坏这一格：留着最后一次拉到的列表，写明错在哪、停在什么时候（决策记录 0037 第 4 条）。

/** 一次拉最新的多少条。 */
const LIMIT = 50

export type AliceInbox = {
  /** 最后一次拉到的报告（新的在前）；还没拉到过是 null。 */
  reports: readonly AliceReport[] | null
  /** 最近一次拉的错；拉到了就清掉。 */
  error: string | null
  /** 最后一次拉到的时刻（毫秒）。 */
  updatedAt: number | null
}

/** 拉收件箱；换了 Agent 由调用方换 key 重来（前一个 Agent 的列表不算数）。 */
export function useAliceInbox(client: AliceClient): AliceInbox {
  const [state, setState] = useState<AliceInbox>({ reports: null, error: null, updatedAt: null })

  useEffect(() => {
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      let wait = ALICE_IDLE_MS
      try {
        const page = await client.inbox({ limit: LIMIT }, abort.signal)
        if (abort.signal.aborted) return
        setState({ reports: page.reports, error: null, updatedAt: Date.now() })
      } catch (error) {
        if (abort.signal.aborted) return
        const message = error instanceof Error ? error.message : String(error)
        setState((current) => ({ ...current, error: message }))
        wait = ALICE_RETRY_MS
      }
      // 这个变量是 effect 或渲染里自己声明的局部量，不是 props / state；react/immutability 把它当成「渲染后重赋值」（oxlint 1.x 新规则的误报）。
      // oxlint-disable-next-line react/immutability
      timer = setTimeout(() => void poll(), wait)
    }
    void poll()
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }, [client])

  return state
}

/** 一条报告引用的文件：选中时读一次；读不到是 null（这一版只列文件名，不在格子里打开）。 */
export function useReportFiles(client: AliceClient, id: string | null): readonly AliceReportFile[] | null {
  const [files, setFiles] = useState<{ key: string; files: readonly AliceReportFile[] } | null>(null)
  useEffect(() => {
    if (!id) return
    const abort = new AbortController()
    client.reportFiles(id, abort.signal).then(
      (list) => {
        if (!abort.signal.aborted) setFiles({ key: id, files: list })
      },
      () => {},
    )
    return () => abort.abort()
  }, [client, id])
  return files && files.key === id ? files.files : null
}
