// SPDX-License-Identifier: AGPL-3.0-only
// 脚本运行时的数据形状（决策记录 0036）：浏览器的脚本 Worker 与本机服务的 Worker 线程共用。这个出口不带编译器（编译器在 ./engine，约 15 MB），
// 主线程与服务的主线程只引这里。

/** 一根 K 线在传进来的数组里占几格：time、open、high、low、close、volume。 */
export const BAR_FIELDS = 6

/** 声明里 `objects` 的两种对象：线段、区间框（决策记录 0036 的修订，#1315）。 */
export type ObjectKind = 'segment' | 'rect'

/** 对象的最大数量：每个 kind 同时活着最多这么多个，超了删最早建的那个（照 Pine 的 max_lines_count / max_boxes_count）。 */
export const MAX_OBJECTS = 500

/**
 * 脚本建的一个对象（宿主已把「往回几根」换成 K 线序号）。segment：from、to 是两端的序号，fromPrice、toPrice 是两端的价格；
 * rect：from 是左沿的序号，fromPrice 是上沿、toPrice 是下沿，to 等于 from（右端看 stop）。
 * stop 是 `stop()` 定下的序号（segment 是停止向右延伸，rect 是右端），没调过是 null。
 */
export type ScriptObject = {
  id: number
  from: number
  fromPrice: number
  to: number
  toPrice: number
  stop: number | null
}

/**
 * 策略的一条意图（决策记录 2026-11-15「脚本策略接口」）：第 bar 根收盘时脚本说的话，宿主只记、不算仓位。
 * entry：按 direction（1 多、-1 空）进场，qty 不是正有限数时用声明里的仓位规模；close：平掉信号号是 signal 的那笔；closeAll：全平。
 * signal 是脚本自取的信号号（声明里 `strategy.signals` 的序号，给名字用）。
 */
export type StrategyIntent =
  | { bar: number; kind: 'entry'; signal: number; direction: 1 | -1; qty: number | null }
  | { bar: number; kind: 'close'; signal: number }
  | { bar: number; kind: 'closeAll' }

/** 一次运行最多记多少条意图：每根最多几条，超了丢后面的（防一根里死循环调 entry 把内存撑满）。 */
export const MAX_INTENTS_PER_BAR = 8

/**
 * 合法脚本 WASM 模块允许从 `katana` 命名空间导入的全部宿主函数（决策记录 0036 + 2026-11-15 策略接口）。
 * `@katanaview/script/engine` 与 `@katanaview/service` 的扩展包装载校验共用这一份真源，避免白名单漂移。
 */
export const SCRIPT_WASM_IMPORTS = [
  'out',
  'input',
  'seg',
  'rect',
  'stop',
  'remove',
  'entry',
  'close',
  'close_all',
] as const

export type ScriptWasmImport = (typeof SCRIPT_WASM_IMPORTS)[number]
