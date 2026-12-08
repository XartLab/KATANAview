// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createScriptRunner, type ScriptRunner } from './script-runner.ts'

// 服务跑的是请求里给的任意字节：内存段要声明上限、不超过 64 页；只许导入 katana 的函数。
const header = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]
/** 只有一个内存段的模块：limits 的字节照 WASM 规范（标志 0 = 只有下限，1 = 下限加上限）。 */
const memoryOnly = (...limits: number[]) =>
  Buffer.from([...header, 0x05, limits.length + 1, 0x01, ...limits]).toString('base64')

let runner: ScriptRunner | null = null
afterEach(() => {
  runner?.close()
  runner = null
})

describe('服务里跑脚本的模块检查', () => {
  it('内存上限超过 64 页、没声明上限的模块不跑', async () => {
    runner = createScriptRunner(500)
    const bars = () => new Float64Array(6)
    expect(await runner.run(memoryOnly(0x01, 0x01, 0x80, 0x01), bars(), 1, [])).toEqual({
      ok: false,
      error: expect.stringContaining('memory maximum over 64'),
    })
    expect(await runner.run(memoryOnly(0x00, 0x80, 0x80, 0x01), bars(), 1, [])).toEqual({
      ok: false,
      error: expect.stringContaining('must declare a maximum'),
    })
    // 64 页以内能过内存检查（这个模块没有 onBar，接着被导出检查挡下）。
    expect(await runner.run(memoryOnly(0x01, 0x01, 0x40), bars(), 1, [])).toEqual({
      ok: false,
      error: 'missing export: onBar',
    })
  })
})
