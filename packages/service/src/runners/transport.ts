// SPDX-License-Identifier: AGPL-3.0-only
// MCP 的 stdio 客户端传输，起的进程自成一个进程组，取消、超时、关闭时整棵进程树一起收拾（#2059 独立审第 1 条：孙进程不能留成孤儿）。
// 出处两处（都是 MIT，2026-11-15 读取）：
// - 整体照官方 MCP SDK 1.32.2 的 client/stdio.js 的 StdioClientTransport（modelcontextprotocol/typescript-sdk，Copyright (c) 2024 Anthropic, PBC）：
//   消息收发、ReadBuffer 与 serializeMessage 直接用 SDK 导出的，环境变量白名单用它的 getDefaultEnvironment。SDK 的传输没有 detached、
//   只能对直接子进程发信号，所以不能直接用；改动：detached 起进程、按进程组发信号、读不到整条消息时把原因留下来（reply larger than…）、自己收 stderr。
//   2026 的 SDK v2（@modelcontextprotocol/client 2.6.0）把这三样从客户端根与 client/stdio 子路径导出，用法不变。
// - 进程组与进程树的做法搬自 DeepSeek Harness 的 packages/subprocess/subprocess-local/src/spawn.ts（deepseek-ai/deepseek-harness，MIT，Copyright (c) 2026 DeepSeek，
//   提交 39163dd3）：POSIX 对 -pgid 发信号，Windows 用 taskkill /PID /T /F；killGroup、taskkillProcessTree 两个函数改写，吞掉发信号时的竞争错误。
// 不做的：服务本身被 SIGKILL 时运行器靠 stdin 关闭自己退出（守规矩的 MCP 服务端会），进程组里的孙进程此时不保证收到。
// 与 SDK v2 的版本协商（versionNegotiation.mode='auto'）：协商的 server/discover 探针在本传输上原地发（SDK 只对它自带的 StdioClientTransport 用一次性兄弟进程探针，
// 子类与自备传输都原地探）。探针超时（老服务端不认这个方法、不回）时 SDK 回落到 initialize，由同一进程接着握手——前提是本传输被认成 stdio 形状：
// 有 pid getter（已有）与 stderr getter（下面），缺了会被当成 HTTP 探针、超时就是连接错误而不是回落。探针期间服务端若直接退出，SDK 报 EraNegotiationFailed，
// 原地探针治不了——那要兄弟进程，本传输做不到，见 process.ts。

import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import type { Stream } from 'node:stream'
import { getDefaultEnvironment } from '@modelcontextprotocol/client/stdio'
import {
  ReadBuffer,
  serializeMessage,
  type JSONRPCMessage,
  type Transport,
  type TransportSendOptions,
} from '@modelcontextprotocol/client'
import { signalTree } from './process-tree.ts'

/** 一条消息最多多大：SDK 的 STDIO_DEFAULT_MAX_BUFFER_SIZE（10 MiB，2026-11-15 读 shared/stdio.js）。超了整个调用失败，原因写明。 */
export const MAX_MESSAGE_BYTES = 10 * 1024 * 1024
/** 关闭序列每一步等多久（毫秒）：SDK 的 StdioClientTransport.close 用 2000（先关 stdin 等、再 SIGTERM 等、再 SIGKILL）；是否合适待测量，#2063。 */
export const CLOSE_GRACE_MS = 2000
/** stderr 留多少字符：失败时附在原因后面给人看；起步值（待定，#2063，没有实测）。 */
const STDERR_TAIL_CHARS = 2000

const platform = process.platform

/**
 * 一个进程现在所有的子孙 pid（POSIX，读 `ps -A -o pid=,ppid=`）：自己 setsid / detached 出去的孙进程不在进程组里，
 * 只能趁直接子进程还活着、父子关系还在时找出来。找不到 ps 就返回空（只靠进程组）。
 */
function descendantsOf(root: number): number[] {
  if (platform === 'win32') return []
  const listing = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' })
  if (listing.status !== 0) return []
  const children = new Map<number, number[]>()
  for (const line of listing.stdout.split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number)
    if (Number.isInteger(pid) && Number.isInteger(ppid)) children.set(ppid, [...(children.get(ppid) ?? []), pid])
  }
  const found: number[] = []
  const queue = [root]
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    for (const child of children.get(next) ?? []) {
      found.push(child)
      queue.push(child)
    }
  }
  return found
}

function signalPid(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal)
  } catch {
    // 已经退出
  }
}

export type TransportOptions = {
  command: string
  args: readonly string[]
  /** 只有这些（加 SDK 的白名单）；见 env.ts。 */
  env: Record<string, string>
  cwd: string
}

export class ProcessGroupTransport implements Transport {
  onclose?: () => void
  onerror?: (error: Error) => void
  onmessage?: (message: JSONRPCMessage) => void
  /** 传输自己发现的失败原因（回复太大、stdout 读不下去）；比「连接断了」更说得清。 */
  failure: string | null = null

  #child: ChildProcessWithoutNullStreams | undefined
  #pid: number | null = null
  #exited: Promise<void> = Promise.resolve()
  #buffer = new ReadBuffer({ maxBufferSize: MAX_MESSAGE_BYTES })
  #stderr = ''

  readonly options: TransportOptions

  constructor(options: TransportOptions) {
    this.options = options
  }

  get pid(): number | null {
    return this.#pid
  }

  /**
   * SDK v2 只凭形状认 stdio 传输（有 stderr 与 pid 两个成员就当 stdio）：缺了 stderr 探针会被当 HTTP、老服务端探针超时就报连接错误而不是回落 initialize。
   * 这里给的只是子进程的 stderr 流（内容自己在 start 里收进 stderrTail，这条通道不往外抄）；进程没起来时是 null，跟 SDK 自带传输一样。
   */
  get stderr(): Stream | null {
    return this.#child?.stderr ?? null
  }

  stderrTail(): string {
    return this.#stderr.trim()
  }

  start(): Promise<void> {
    if (this.#child) throw new Error('transport already started')
    return new Promise((resolve, reject) => {
      const child = spawn(this.options.command, [...this.options.args], {
        env: { ...getDefaultEnvironment(), ...this.options.env },
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: false,
        cwd: this.options.cwd,
        // POSIX：自成进程组，pid 就是组号；Windows 靠 taskkill /T 找子孙。
        detached: platform !== 'win32',
        windowsHide: true,
      })
      this.#child = child
      this.#exited = new Promise((done) => {
        child.once('exit', () => done())
        // 起不来（命令不存在）没有 exit 事件：当作已经退出，别让关闭序列白等。
        child.once('error', () => {
          if (child.pid === undefined) {
            this.#child = undefined
            done()
          }
        })
      })
      child.once('error', (error) => {
        reject(error)
        this.onerror?.(error)
      })
      child.once('spawn', () => {
        this.#pid = child.pid ?? null
        resolve()
      })
      // 直接子进程退出后，同组还活着的孙进程也收掉：它们拿着 stdout 的另一端，不收的话 close 事件永远不来，也会一直占着 CPU。
      child.once('exit', () => {
        if (this.#pid !== null) signalTree(this.#pid, 'SIGKILL')
      })
      child.once('close', () => {
        this.#child = undefined
        this.onclose?.()
      })
      child.stdin.on('error', (error) => this.onerror?.(error))
      child.stdout.on('error', (error) => this.onerror?.(error))
      child.stderr.on('data', (chunk: Buffer) => {
        this.#stderr = (this.#stderr + chunk.toString()).slice(-STDERR_TAIL_CHARS)
      })
      child.stdout.on('data', (chunk: Buffer) => {
        try {
          this.#buffer.append(chunk)
          for (let message = this.#buffer.readMessage(); message !== null; message = this.#buffer.readMessage())
            this.onmessage?.(message)
        } catch (error) {
          const text = error instanceof Error ? error.message : String(error)
          this.failure = text.includes('exceeded maximum size')
            ? 'reply larger than 10 MiB'
            : `unreadable output: ${text}`
          this.onerror?.(error instanceof Error ? error : new Error(text))
          this.terminate().catch(() => {})
        }
      })
    })
  }

  send(message: JSONRPCMessage, _options?: TransportSendOptions): Promise<void> {
    return new Promise((resolve) => {
      const child = this.#child
      if (!child) throw new Error('Not connected')
      if (child.stdin.write(serializeMessage(message))) resolve()
      else child.stdin.once('drain', resolve)
    })
  }

  /** 正常收尾：关 stdin 等它自己退，不退就按组发 SIGTERM、再 SIGKILL。 */
  async close(): Promise<void> {
    const child = this.#child
    if (!child) return
    try {
      child.stdin.end()
    } catch {
      // 已经关了
    }
    if (await this.#exitedWithin(CLOSE_GRACE_MS)) return this.#finish()
    return this.terminate()
  }

  /** 马上收拾整棵树：SIGTERM，宽限后 SIGKILL，等直接子进程真退出。 */
  async terminate(): Promise<void> {
    if (!this.#child || this.#pid === null) return
    // 先把子孙找出来（直接子进程一死，脱离进程组的孙进程就找不到父了），再按组与逐个发。
    const strays = descendantsOf(this.#pid)
    signalTree(this.#pid, 'SIGTERM')
    for (const pid of strays) signalPid(pid, 'SIGTERM')
    if (!(await this.#exitedWithin(CLOSE_GRACE_MS))) {
      signalTree(this.#pid, 'SIGKILL')
      await this.#exited
    }
    // 直接子进程退出后，没听 SIGTERM 的孙进程补一刀。
    for (const pid of strays) signalPid(pid, 'SIGKILL')
    this.#finish()
  }

  #finish(): void {
    // 直接子进程退了：同组残留已在 exit 事件里收掉；这里清缓冲。
    this.#buffer.clear()
  }

  async #exitedWithin(ms: number): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), ms)
      timer.unref()
    })
    try {
      return await Promise.race([this.#exited.then(() => true as const), timeout])
    } finally {
      clearTimeout(timer)
    }
  }
}
