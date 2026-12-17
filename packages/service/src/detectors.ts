// SPDX-License-Identifier: AGPL-3.0-only
// 各提供方的探测器装在一起（正式与开发入口共用）：加一个提供方的探测 = 在这里加一个探测器（决策记录 0062 第 9 条）。
import { ENGINE_BRIDGE_URL } from '@katanaview/market/wire/engine'
import { createDetection, realProbes, type Detection } from './connection-detect.ts'
import { engineDetector } from './engines/detect.ts'
import { engineUrlFromEnv } from './engines/nautilus-bridge.ts'
import { qmtDetector } from './exchanges/qmt/detect.ts'

export function createDefaultDetection(log: (message: string, error?: unknown) => void): Detection {
  const probes = realProbes()
  const detection = createDetection(
    [qmtDetector(probes), engineDetector(probes, engineUrlFromEnv(process.env) ?? ENGINE_BRIDGE_URL)],
    { log },
  )
  detection.warm()
  return detection
}
