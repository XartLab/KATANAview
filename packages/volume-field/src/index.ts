// SPDX-License-Identifier: MIT
// 成交量场 wasm 的加载器：宿主交进 .wasm 的字节（不碰 DOM 与 Node 内置），拿回能建场的模块。来历与原理见 README.md。

/** 一根 K 线：开盘时间（毫秒）、开、高、低、收、量。 */
export type VolumeFieldBar = {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export type VolumeFieldOptions = {
  /** 格宽（价格单位），正的有限数。 */
  step: number
  /** 影线密度（实体是 1），0–1；不是有限数时按 0.5。 */
  wickWeight: number
  /** 滚动剖面算最近几根（至少 1）。 */
  window: number
  /** 价值区占剖面总量的比例，0–1。 */
  valueArea: number
}

/** 一根的分摊：从第 first 格起，依次是 masses。量不是正数、价不是有限数时 masses 是空的。 */
export type VolumeColumn = { first: number; masses: Float64Array }

/** 滚动剖面的 POC 与价值区（格子序号）；窗口里没有量时都是 null。 */
export type VolumeLevels = { poc: number | null; valueArea: readonly [low: number, high: number] | null }

export type VolumeFieldEngine = {
  /** 收一根：replace 为真时换掉最后一根（还在走的实时那根），没有根时等于新加。交回这一根的分摊与此刻的剖面。 */
  push(bar: VolumeFieldBar, replace?: boolean): { column: VolumeColumn; levels: VolumeLevels }
  /** 放掉 wasm 里的场；之后不能再用。 */
  dispose(): void
}

export type VolumeFieldModule = {
  /** 建一个场；step 不是正的有限数时是 null。 */
  create(options: VolumeFieldOptions): VolumeFieldEngine | null
}

type Exports = {
  memory: WebAssembly.Memory
  vf_new(step: number, wickWeight: number, window: number, valueArea: number): number
  vf_drop(handle: number): void
  vf_push(
    handle: number,
    replace: number,
    time: number,
    open: number,
    high: number,
    low: number,
    close: number,
    volume: number,
  ): number
  vf_first(handle: number): number
  vf_masses(handle: number): number
  vf_levels(handle: number, out: number): void
  vf_alloc(count: number): number
  vf_free(pointer: number, count: number): void
}

const finiteOrNull = (value: number) => (Number.isFinite(value) ? value : null)

export async function loadVolumeField(wasm: BufferSource): Promise<VolumeFieldModule> {
  const { instance } = await WebAssembly.instantiate(wasm, {})
  const api = instance.exports as unknown as Exports
  // vf_levels 的输出：三个 f64，整个模块共用一块（JS 单线程，用完马上读出来）。
  const levelsAt = api.vf_alloc(3)
  return {
    create(options) {
      const window = Math.max(1, Math.min(0xffff_ffff, Math.floor(options.window) || 1))
      const handle = api.vf_new(options.step, options.wickWeight, window, options.valueArea)
      if (handle === 0) return null
      let alive = true
      return {
        push(bar, replace = false) {
          if (!alive) throw new Error('成交量场已经放掉了')
          const count =
            api.vf_push(handle, replace ? 1 : 0, bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume) >>> 0
          const first = api.vf_first(handle)
          const pointer = api.vf_masses(handle)
          // 内存可能在 push 时长大，视图每次现取。
          const masses =
            count > 0 && pointer !== 0
              ? new Float64Array(api.memory.buffer, pointer, count).slice()
              : new Float64Array()
          api.vf_levels(handle, levelsAt)
          const levels = new Float64Array(api.memory.buffer, levelsAt, 3)
          const poc = at(levels, 0)
          const low = at(levels, 1)
          const high = at(levels, 2)
          const valueArea = Number.isFinite(low) && Number.isFinite(high) ? ([low, high] as const) : null
          return {
            column: { first: masses.length > 0 ? first : 0, masses },
            levels: { poc: finiteOrNull(poc), valueArea },
          }
        },
        dispose() {
          if (!alive) return
          alive = false
          api.vf_drop(handle)
        },
      }
    },
  }
}

/** 下标一定在范围内的取值；越界是我们的 bug，别悄悄变成 undefined。 */
function at(values: ArrayLike<number>, index: number): number {
  const value = values[index]
  if (value === undefined) throw new RangeError(`index ${index} out of range ${values.length}`)
  return value
}
