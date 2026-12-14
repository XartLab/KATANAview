// SPDX-License-Identifier: AGPL-3.0-only
import { loadVolumeField, type VolumeFieldModule } from '@katanaview/volume-field'
import wasmUrl from '@katanaview/volume-field/volume_field.wasm?url'

// 成交量场的 wasm（约 52 KB）：画图 Worker 里第一个切到成交量场的热力图要用时才取、实例化，之后各面板共用一份模块。

let module: Promise<VolumeFieldModule> | null = null

export const loadFieldModule = (): Promise<VolumeFieldModule> =>
  (module ??= fetch(wasmUrl)
    .then((response) => {
      if (!response.ok) throw new Error(`volume_field.wasm: HTTP ${response.status}`)
      return response.arrayBuffer()
    })
    .then((bytes) => loadVolumeField(bytes))
    .catch((error: unknown) => {
      // 取失败了下次再试，不把失败缓存住。
      module = null
      throw error
    }))
