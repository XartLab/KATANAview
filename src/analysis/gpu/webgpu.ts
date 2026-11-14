// SPDX-License-Identifier: AGPL-3.0-only

// WebGPU 能不能用：`navigator.gpu` 在，且 requestAdapter() 拿得到适配器（拿到 null 就是这台机器没有可用的 GPU 驱动）。
// 探测一次、缓存结果；任何异常都当不可用，由调用方回落到 Vega，不报错。

let probe: Promise<boolean> | null = null

export function webGpuAvailable(): Promise<boolean> {
  probe ??= (async () => {
    try {
      if (typeof navigator === 'undefined' || !('gpu' in navigator) || !navigator.gpu) return false
      return (await navigator.gpu.requestAdapter()) !== null
    } catch {
      return false
    }
  })()
  return probe
}
