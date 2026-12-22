// SPDX-License-Identifier: AGPL-3.0-only
// 连接的探测（决策记录 0062 第 2 条，#2867）：每个提供方声明自己认哪几种信号（探测器），服务启动时跑一遍、界面来问时再跑（30 秒内用上一次的结果）。
// 只报「发现了什么、连上要填什么」，从不替人连：连不连由界面上那一下点击定（0063 第 4 条）。

import { execFile } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { createConnection } from 'node:net'
import { homedir } from 'node:os'

/** 探到的一个提供方：summary 是界面那一行里认人的部分（资金账号、文件夹），fields 是点「连接」时交给 /connections 的值。 */
export type Detected = { provider: string; summary: string; fields: Record<string, string> }

export type Detector = { provider: string; detect(): Promise<Detected | null> }

/** 探测器用到的本机信号；单测换成假的。 */
export type DetectProbes = {
  platform: NodeJS.Platform
  /** 命令在 PATH 上的绝对路径；没有是 null。 */
  which(command: string): Promise<string | null>
  isFile(path: string): boolean
  isDir(path: string): boolean
  /** 文件夹里的子文件夹名；读不了是空。 */
  subdirs(path: string): string[]
  cwd: string
  home: string
  portOpen(host: string, port: number, timeoutMs: number): Promise<boolean>
}

/** 30 秒内再问用上一次的结果（起步值，待定：qmtcli 一次探测要过 QMT 的策略桥，几百毫秒到几秒，不该每个面板挂载都跑一遍）。 */
export const DETECT_TTL_MS = 30_000
const WHICH_TIMEOUT_MS = 3000
const MAX_SUBDIRS = 200

const statOf = (path: string) => {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

/** `where`（Windows）或 `which` 的第一行；Windows 上优先 .exe（.cmd 不经 shell 起不来）。 */
export function pickWhich(stdout: string, platform: NodeJS.Platform): string | null {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (platform === 'win32') return lines.find((line) => /\.(exe|com)$/i.test(line)) ?? null
  return lines[0] ?? null
}

export const realProbes = (cwd = process.cwd()): DetectProbes => ({
  platform: process.platform,
  which: (command) =>
    new Promise((resolve) => {
      execFile(
        process.platform === 'win32' ? 'where' : 'which',
        [command],
        { timeout: WHICH_TIMEOUT_MS, windowsHide: true, encoding: 'utf8', shell: false },
        (error, stdout) => resolve(error ? null : pickWhich(stdout, process.platform)),
      )
    }),
  isFile: (path) => statOf(path)?.isFile() === true,
  isDir: (path) => statOf(path)?.isDirectory() === true,
  subdirs: (path) => {
    try {
      return readdirSync(path, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .slice(0, MAX_SUBDIRS)
        .map((entry) => entry.name)
    } catch {
      return []
    }
  },
  cwd,
  home: homedir(),
  portOpen: (host, port, timeoutMs) =>
    new Promise((resolve) => {
      const socket = createConnection({ host, port })
      const done = (open: boolean) => {
        socket.destroy()
        resolve(open)
      }
      socket.setTimeout(timeoutMs, () => done(false))
      socket.once('connect', () => done(true))
      socket.once('error', () => done(false))
    }),
})

export type Detection = {
  /** 服务启动时调一次：先跑着，界面第一次来问时多半已经有结果。 */
  warm(): void
  list(): Promise<readonly Detected[]>
}

export function createDetection(
  detectors: readonly Detector[],
  options: { ttlMs?: number; now?: () => number; log?: (message: string, error?: unknown) => void } = {},
): Detection {
  const ttlMs = options.ttlMs ?? DETECT_TTL_MS
  const now = options.now ?? Date.now
  const log = options.log ?? (() => {})
  let cached: { at: number; items: Detected[] } | null = null
  let running: Promise<Detected[]> | null = null

  const run = (): Promise<Detected[]> => {
    running ??= Promise.all(
      detectors.map((item) =>
        item.detect().catch((error: unknown) => {
          log(`detect ${item.provider} failed`, error)
          return null
        }),
      ),
    ).then((found) => {
      const items = found.filter((item): item is Detected => item !== null)
      cached = { at: now(), items }
      running = null
      return items
    })
    return running
  }

  return {
    warm: () => void run(),
    list: () => (cached && now() - cached.at < ttlMs ? Promise.resolve(cached.items) : run()),
  }
}
