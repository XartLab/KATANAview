// SPDX-License-Identifier: AGPL-3.0-only
// 一个运行器进程的一次生命（#2059）：起进程、MCP 握手、列 tool、调 tool（带进度、取消、超时）、关。一个调用一个进程，调用完就关：
// 崩了、被杀、超时只坏这一次调用，不留半死的进程；取消 = 杀进程。
// 协议用官方 MCP SDK v2（@modelcontextprotocol/client，Apache-2.0）；传输是自己的 ProcessGroupTransport（transport.ts：进程组，整棵树一起收拾）。
// 版本协商 mode='auto'：先 server/discover 探针问 2026 协议，老服务端（不认探针、超时不回，如旧 Python 运行器）回落到 2025 的 initialize 握手，同一进程接着用。
// 做法照 DeepSeek Harness 的 packages/mcp/mcp-client/src/{generation,probe,transport}.ts（deepseek-ai/deepseek-harness，MIT，Copyright (c) 2026 DeepSeek，
// 提交 39163dd3，2026-11-15 读取）：一个传输一个「世代」，关闭幂等并等进程真退出；探测时分页列 tool、有页数上限（它的 PROBE_MAX_PAGES = 16）、
// 失败按阶段分类。改动：不接它的 Cordis 与重连（我们一次调用一个进程，下一次调用就是重启），子进程环境见 env.ts。

import { Client, SdkError, SdkErrorCode, type CallToolResult, type Tool } from '@modelcontextprotocol/client'
import { runnerEnv } from './env.ts'
import { RunnerError } from './errors.ts'
import type { RunnerEntry } from './manifest.ts'
import { ProcessGroupTransport } from './transport.ts'

/** 分页列 tool 最多翻几页：照 DSH probe.ts 的 PROBE_MAX_PAGES（防游标死循环），那边写「cursor loop or firehose server ends as truncation」。v2 的 listTools 无游标调用自己翻页聚合，这个数传给它的 listMaxPages，超限抛 ListPaginationExceeded，按 bad_result 报。 */
const LIST_MAX_PAGES = 16
/**
 * server/discover 探针最多等多久（毫秒）。只有完全不回话的老服务端才等满它（每次取数一个进程，就白等一次）；超了按老服务端走 initialize，2026 服务端走老握手也能用。
 * 2027-01-01 本机实测「起进程到回出探针」各 20 次（中位 / 最大，毫秒）：2026 服务端 112/114（fixtures/runner-fixture.mjs）、113/115（新闻样板包）；
 * 老服务端回错即回落，23/25（misbehaving-runner.mjs）、1135/1186（Python mcp 1.30 的 FastMCP）。取 2000：约为量到的最慢值的 1.7 倍，给机器忙时留余量。
 */
const PROBE_TIMEOUT_MS = 2_000

export type Progress = { progress: number; total?: number; message?: string }

export type CallOptions = {
  signal: AbortSignal
  /** 一次调用最多多久（毫秒）；运行器每发一次进度通知就重新计。 */
  timeoutMs: number
  /** 不管有没有进度，总共最多多久（毫秒）。 */
  maxTotalMs: number
  onProgress?: (progress: Progress) => void
}

export type Session = {
  readonly pid: number | null
  listTools(timeoutMs: number): Promise<Tool[]>
  callTool(name: string, args: Record<string, unknown>, options: CallOptions): Promise<CallToolResult>
  /** 正常收尾：关 stdin，等进程退出。 */
  close(): Promise<void>
  /** 马上停：先 SIGTERM，再走正常收尾（SDK 的关闭序列：等 2 秒、SIGTERM、再等 2 秒、SIGKILL）。取消与超时用它。 */
  terminate(): Promise<void>
}

export type OpenOptions = {
  entry: RunnerEntry
  /** 已经解析好、确认在扩展目录里的工作目录（manifest.ts 的 runnerCwd）。 */
  cwd: string
  startTimeoutMs: number
  signal?: AbortSignal
}

/** 起一个运行器进程并握手；失败就把进程收拾干净再抛 start_failed。 */
export async function openSession(options: OpenOptions): Promise<Session> {
  const { entry } = options
  const transport = new ProcessGroupTransport({
    command: entry.command,
    args: entry.args,
    env: runnerEnv(entry),
    cwd: options.cwd,
  })
  const client = new Client(
    { name: 'katana-service', version: '1' },
    {
      capabilities: {},
      listMaxPages: LIST_MAX_PAGES,
      versionNegotiation: { mode: 'auto', probe: { timeoutMs: Math.min(PROBE_TIMEOUT_MS, options.startTimeoutMs) } },
    },
  )
  // 进程没了的原因：我们自己关的不算崩。
  let closing = false
  let lost = false
  transport.onclose = () => {
    lost = !closing
  }
  const detail = () => (transport.stderrTail() === '' ? '' : `: ${transport.stderrTail()}`)

  const terminate = async () => {
    closing = true
    await transport.terminate()
    await client.close().catch(() => {})
  }
  const close = async () => {
    closing = true
    await client.close().catch(() => {})
  }

  try {
    await client.connect(transport, {
      timeout: options.startTimeoutMs,
      ...(options.signal ? { signal: options.signal } : {}),
    })
  } catch (error) {
    await terminate()
    if (options.signal?.aborted)
      throw options.signal.reason instanceof RunnerError
        ? options.signal.reason
        : new RunnerError('cancelled', 'Cancelled')
    throw new RunnerError('start_failed', `Runner ${entry.id} did not start: ${messageOf(error)}${detail()}`)
  }

  /** SDK v2 的错误换成我们的：本地失败是 SdkError（码是字符串，如 REQUEST_TIMEOUT、CONNECTION_CLOSED）、对端回的 JSON-RPC 错误是 ProtocolError（码是 -32601 这类数）；断线是崩（我们没关的话），超时、取消各归各。 */
  const classify = (error: unknown, signal?: AbortSignal): RunnerError => {
    if (error instanceof RunnerError) return error
    if (signal?.aborted)
      return signal.reason instanceof RunnerError ? signal.reason : new RunnerError('cancelled', 'Cancelled')
    if (transport.failure) return new RunnerError('bad_result', `Runner ${entry.id}: ${transport.failure}`)
    if (SdkError.isInstance(error) && error.code === SdkErrorCode.RequestTimeout)
      return new RunnerError('timeout', `Runner ${entry.id} timed out${detail()}`)
    if (SdkError.isInstance(error) && error.code === SdkErrorCode.ListPaginationExceeded)
      return new RunnerError('bad_result', `Runner ${entry.id}: bad result (listed tools over ${LIST_MAX_PAGES} pages)`)
    if (
      lost ||
      (SdkError.isInstance(error) && error.code === SdkErrorCode.ConnectionClosed) ||
      (SdkError.isInstance(error) && error.code === SdkErrorCode.EraNegotiationFailed)
    )
      return new RunnerError('crashed', `Runner ${entry.id} process exited unexpectedly${detail()}`)
    return new RunnerError('tool_error', `Runner ${entry.id}: ${messageOf(error)}${detail()}`)
  }

  return {
    get pid() {
      return transport.pid
    },
    async listTools(timeoutMs) {
      try {
        // 无游标调用：SDK v2 自己翻页聚合（上限是上面构造的 listMaxPages，超限抛 ListPaginationExceeded，由 classify 归 bad_result）。
        const result = await client.listTools(undefined, { timeout: timeoutMs })
        return result.tools
      } catch (error) {
        throw classify(error)
      }
    },
    async callTool(name, args, call) {
      try {
        return await client.callTool(
          { name, arguments: args },
          {
            signal: call.signal,
            timeout: call.timeoutMs,
            resetTimeoutOnProgress: true,
            maxTotalTimeout: call.maxTotalMs,
            onprogress: (progress) => {
              call.onProgress?.({
                progress: progress.progress,
                ...(progress.total === undefined ? {} : { total: progress.total }),
                ...(progress.message === undefined ? {} : { message: progress.message }),
              })
            },
          },
        )
      } catch (error) {
        throw classify(error, call.signal)
      }
    },
    close,
    terminate,
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
