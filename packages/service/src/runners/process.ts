// SPDX-License-Identifier: AGPL-3.0-only
// 一个运行器进程的一次生命（#2059）：起进程、MCP 握手、列 tool、调 tool（带进度、取消、超时）、关。一个调用一个进程，调用完就关：
// 崩了、被杀、超时只坏这一次调用，不留半死的进程；取消 = 杀进程。
// 协议用官方 MCP SDK（@modelcontextprotocol/sdk 1.32.2，MIT）的 Client 与 StdioClientTransport，不自写。
// 做法照 DeepSeek Harness 的 packages/mcp/mcp-client/src/{generation,probe,transport}.ts（deepseek-ai/deepseek-harness，MIT，Copyright (c) 2026 DeepSeek，
// 提交 39163dd3，2026-11-15 读取）：一个传输一个「世代」，关闭幂等并等进程真退出；探测时分页列 tool、有页数上限（它的 PROBE_MAX_PAGES = 16）、
// 失败按阶段分类。改动：不接它的 Cordis 与重连（我们一次调用一个进程，下一次调用就是重启），子进程环境见 env.ts。

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { ErrorCode, McpError, type CallToolResult, type Tool } from '@modelcontextprotocol/sdk/types.js'
import { runnerEnv } from './env.ts'
import { RunnerError } from './errors.ts'
import type { RunnerEntry } from './manifest.ts'

/** 分页列 tool 最多翻几页：照 DSH probe.ts 的 PROBE_MAX_PAGES（防游标死循环），那边写「cursor loop or firehose server ends as truncation」。 */
const LIST_MAX_PAGES = 16
/** stderr 留多少字符：失败时附在原因后面给人看；起步值（待定，#2063，没有实测）。 */
const STDERR_TAIL_CHARS = 2000

export type Progress = { progress: number; total?: number; message?: string }

export type CallOptions = {
  signal: AbortSignal
  /** 一次调用最多多久（毫秒）；运行器每发一次进度通知就重新计。 */
  timeoutMs: number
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
  const transport = new StdioClientTransport({
    command: entry.command,
    args: entry.args,
    env: runnerEnv(entry),
    cwd: options.cwd,
    stderr: 'pipe',
  })
  let stderr = ''
  transport.stderr?.on('data', (chunk: Buffer | string) => {
    stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL_CHARS)
  })
  const client = new Client({ name: 'katana-service', version: '1' }, { capabilities: {} })
  // 进程没了的原因：我们自己关的不算崩。
  let closing = false
  let lost = false
  transport.onclose = () => {
    lost = !closing
  }
  const detail = () => (stderr.trim() === '' ? '' : `: ${stderr.trim()}`)

  const terminate = async () => {
    closing = true
    const pid = transport.pid
    if (pid !== null) {
      try {
        process.kill(pid, 'SIGTERM')
      } catch {
        // 已经退出
      }
    }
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

  /** SDK 的错误换成我们的：断线是崩（我们没关的话），超时、取消各归各。 */
  const classify = (error: unknown, signal?: AbortSignal): RunnerError => {
    if (error instanceof RunnerError) return error
    if (signal?.aborted)
      return signal.reason instanceof RunnerError ? signal.reason : new RunnerError('cancelled', 'Cancelled')
    if (error instanceof McpError && error.code === ErrorCode.RequestTimeout)
      return new RunnerError('timeout', `Runner ${entry.id} timed out${detail()}`)
    if (lost || (error instanceof McpError && error.code === ErrorCode.ConnectionClosed))
      return new RunnerError('crashed', `Runner ${entry.id} process exited unexpectedly${detail()}`)
    return new RunnerError('tool_error', `Runner ${entry.id}: ${messageOf(error)}${detail()}`)
  }

  return {
    get pid() {
      return transport.pid
    },
    async listTools(timeoutMs) {
      const tools: Tool[] = []
      let cursor: string | undefined
      try {
        for (let page = 0; page < LIST_MAX_PAGES; page += 1) {
          const result = await client.listTools(cursor === undefined ? {} : { cursor }, { timeout: timeoutMs })
          tools.push(...result.tools)
          cursor = result.nextCursor
          if (cursor === undefined) return tools
        }
      } catch (error) {
        throw classify(error)
      }
      throw new RunnerError('bad_result', `Runner ${entry.id} listed tools over ${LIST_MAX_PAGES} pages`)
    },
    async callTool(name, args, call) {
      try {
        const result = await client.callTool({ name, arguments: args }, undefined, {
          signal: call.signal,
          timeout: call.timeoutMs,
          resetTimeoutOnProgress: true,
          onprogress: (progress) => {
            call.onProgress?.({
              progress: progress.progress,
              ...(progress.total === undefined ? {} : { total: progress.total }),
              ...(progress.message === undefined ? {} : { message: progress.message }),
            })
          },
        })
        return result as CallToolResult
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
