// SPDX-License-Identifier: AGPL-3.0-only
// 策略引擎的探测器（决策记录 0062 第 2 条）：找一个含 scripts/katana.py 的 k-atana 文件夹，按顺序看
// 服务的工作目录与它的上级、KATANAview 仓库旁边的文件夹、家目录下的 k-atana / katana。
// 引擎桥的端口已经有人在听：引擎已经在跑（本机服务的桥客户端自己会连上），不再建议托管一个（会抢端口）。

import { dirname, join } from 'node:path'
import { ENGINE_BRIDGE_URL } from '@katanaview/market/wire/engine'
import type { DetectProbes, Detector } from '../connection-detect.ts'
import { ENGINE_PROVIDER } from './engine-process.ts'

/** 问端口最多等多久：本机回环，起步值，待定。 */
const PORT_PROBE_MS = 500

const ancestors = (start: string): string[] => {
  const out: string[] = []
  for (let dir = start; ; dir = dirname(dir)) {
    out.push(dir)
    if (dirname(dir) === dir) return out
  }
}

/** 按顺序要看的文件夹（去重）。 */
export function engineCandidates(probes: Pick<DetectProbes, 'cwd' | 'home' | 'isFile' | 'subdirs'>): string[] {
  const up = ancestors(probes.cwd)
  const checkout = up.find((dir) => probes.isFile(join(dir, 'pnpm-workspace.yaml'))) ?? probes.cwd
  const parent = dirname(checkout)
  const siblings = parent === checkout ? [] : probes.subdirs(parent).map((name) => join(parent, name))
  const home = ['k-atana', 'katana'].map((name) => join(probes.home, name))
  return [...new Set([...up, ...siblings, ...home])]
}

export function engineDetector(probes: DetectProbes, bridgeUrl: string = ENGINE_BRIDGE_URL): Detector {
  return {
    provider: ENGINE_PROVIDER,
    async detect() {
      const url = new URL(bridgeUrl)
      if (await probes.portOpen(url.hostname.replace(/^\[|\]$/g, ''), Number(url.port), PORT_PROBE_MS)) return null
      const folder = engineCandidates(probes).find((dir) => probes.isFile(join(dir, 'scripts', 'katana.py')))
      return folder ? { provider: ENGINE_PROVIDER, summary: folder, fields: { folder } } : null
    },
  }
}
