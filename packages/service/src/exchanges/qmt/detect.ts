// SPDX-License-Identifier: AGPL-3.0-only
// QMT 的探测器（决策记录 0062 第 2 条）：PATH 上有 qmtcli，且 `qmtcli account asset` 回 ok 带资金账号，才算探到。
// 探到了交给界面的是 qmtcli 的绝对路径（连接只要这一项），和资金账号（那一行里给人认的）。

import type { DetectProbes, Detector } from '../../connection-detect.ts'
import { parseEnvelope, runQmtcli, type RunQmtcli } from './qmtcli.ts'

/** 一次探测最多等多久：同验证连桥的 8 秒（manager.ts 的 verifyMs），起步值，待定。 */
export const QMT_PROBE_MS = 8000

export function qmtDetector(probes: Pick<DetectProbes, 'which'>, run: RunQmtcli = runQmtcli): Detector {
  return {
    provider: 'qmt',
    async detect() {
      const command = await probes.which('qmtcli')
      if (!command) return null
      try {
        const data = parseEnvelope(await run([command, 'account', 'asset'], QMT_PROBE_MS), 'asset')
        const raw = typeof data === 'object' && data !== null ? (data as Record<string, unknown>).account_id : undefined
        const account = typeof raw === 'string' || typeof raw === 'number' ? String(raw) : ''
        return account ? { provider: 'qmt', summary: account, fields: { command } } : null
      } catch {
        return null
      }
    },
  }
}
