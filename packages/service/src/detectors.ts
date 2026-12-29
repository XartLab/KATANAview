// SPDX-License-Identifier: AGPL-3.0-only
// 各提供方的探测器装在一起（正式与开发入口共用）：加一个提供方的探测 = 在这里加一个探测器（决策记录 0062 第 9 条）。
import { ENGINE_BRIDGE_URL } from '@katanaview/market/wire/engine'
import { createDetection, realProbes, type Detection } from './connection-detect.ts'
import { engineDetector } from './engines/detect.ts'
import { engineUrlFromEnv } from './engines/nautilus-bridge.ts'
import { qmtDetector } from './exchanges/qmt/detect.ts'
import { tdxLocalDetector } from './exchanges/tdx-local/detect.ts'

/** available：这个服务装配了管理接口的提供方；没装配的探到了也连不上，不报。 */
export function createDefaultDetection(
  log: (message: string, error?: unknown) => void,
  available: readonly string[],
): Detection {
  const probes = realProbes()
  const detectors = [
    qmtDetector(probes),
    tdxLocalDetector(probes),
    engineDetector(probes, engineUrlFromEnv(process.env) ?? ENGINE_BRIDGE_URL),
  ]
  const detection = createDetection(
    detectors.filter((item) => available.includes(item.provider)),
    { log },
  )
  detection.warm()
  return detection
}
