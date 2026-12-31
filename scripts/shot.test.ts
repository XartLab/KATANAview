// SPDX-License-Identifier: AGPL-3.0-only
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import shotConfig, { pinWebServerCwd, SHOT_REPO_ROOT } from '../e2e/shot/playwright.config'
import {
  ASHARE_SHOT_TIME,
  DEFAULT_SHOT_TIME,
  parseShotArgs,
  sha256Hex,
  shotSlug,
  verifyIdenticalCaptures,
} from '../e2e/shot/plan'

describe('parseShotArgs（#3737 E2）', () => {
  it('解析面板、内置工具、状态、虚拟时间、推进毫秒与连截校验', () => {
    const plan = parseShotArgs([
      '--panel=analysis:cn-auction',
      '--state=empty',
      '--time=ashare',
      '--advance-ms=5000',
      '--width=640',
      '--height=400',
      '--dpr=2',
      '--symbol=none',
      '--settings={"tab":"detail"}',
      '--toolbar',
      '--verify-identical',
    ])
    expect(plan).toEqual({
      panel: 'analysis:cn-auction',
      kind: 'analysis',
      tool: 'cn-auction',
      state: 'empty',
      time: ASHARE_SHOT_TIME,
      advanceMs: 5000,
      width: 640,
      height: 400,
      dpr: 2,
      symbol: null,
      settings: { tool: 'cn-auction', tab: 'detail' },
      toolbar: true,
      fullPage: false,
      repeat: 3,
      verifyIdentical: true,
      outDir: 'test-results/shot',
    })
    expect(shotSlug(plan)).toBe('analysis_cn-auction-empty')
  })

  it('支持位置参数与默认虚拟时间', () => {
    const plan = parseShotArgs(['accounts'])
    expect(plan.kind).toBe('accounts')
    expect(plan.state).toBe('normal')
    expect(plan.time).toBe(DEFAULT_SHOT_TIME)
    expect(plan.repeat).toBe(1)
    expect(plan.verifyIdentical).toBe(false)
  })

  it('缺少面板、非法状态、非法时间或负数推进时报错并给出修复说明', () => {
    expect(() => parseShotArgs([])).toThrow(/\[FIX\]/)
    expect(() => parseShotArgs(['--panel=accounts', '--state=bogus'])).toThrow(/\[FIX\]/)
    expect(() => parseShotArgs(['--panel=accounts', '--time=not-a-date'])).toThrow(/\[FIX\]/)
    expect(() => parseShotArgs(['--panel=accounts', '--advance-ms=-1'])).toThrow(/\[FIX\]/)
    expect(() => parseShotArgs(['--panel=accounts', '--settings=[]'])).toThrow(/\[FIX\]/)
    expect(() => parseShotArgs(['--panel=accounts', '--repeat=1', '--verify-identical'])).toThrow(/\[FIX\]/)
  })
})

describe('verifyIdenticalCaptures（零容差逐像素校验）', () => {
  const makeCapture = (run: number, bytes: Uint8Array) => ({
    run,
    bytes,
    sha256: sha256Hex(bytes),
    byteLength: bytes.byteLength,
  })

  it('连截 3 次字节完全相同时通过', () => {
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 42, 99])
    const result = verifyIdenticalCaptures([
      makeCapture(1, new Uint8Array(png)),
      makeCapture(2, new Uint8Array(png)),
      makeCapture(3, new Uint8Array(png)),
    ])
    expect(result.ok).toBe(true)
    expect(result.mismatches).toEqual([])
    expect(result.byteLength).toBe(png.byteLength)
    expect(new Set(result.hashes).size).toBe(1)
  })

  it('第 3 次仅偏移 1 个字节即判红，并报告偏移与修复提示（改坏会红）', () => {
    const png1 = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 42, 99])
    const png3 = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 43, 99])
    const result = verifyIdenticalCaptures([
      makeCapture(1, new Uint8Array(png1)),
      makeCapture(2, new Uint8Array(png1)),
      makeCapture(3, png3),
    ])
    expect(result.ok).toBe(false)
    expect(result.mismatches).toHaveLength(1)
    expect(result.mismatches[0]?.run).toBe(3)
    expect(result.mismatches[0]?.firstDiffOffset).toBe(8)
    expect(result.message).toMatch(/\[FIX\]/)
  })

  it('空截图或次数不足 2 次时判红并给出修复说明', () => {
    const empty = verifyIdenticalCaptures([makeCapture(1, new Uint8Array()), makeCapture(2, new Uint8Array())])
    expect(empty.ok).toBe(false)
    expect(empty.message).toMatch(/\[FIX\]/)

    const single = verifyIdenticalCaptures([makeCapture(1, new Uint8Array([1, 2, 3]))])
    expect(single.ok).toBe(false)
    expect(single.message).toMatch(/\[FIX\]/)
  })
})

describe('e2e/shot/playwright.config（继承的 webServer 固定仓库根目录）', () => {
  it('每个继承的 webServer 显式把 cwd 固定在仓库根目录，避免嵌套配置从 e2e/shot 启动失败', () => {
    const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
    expect(SHOT_REPO_ROOT).toBe(repoRoot)
    const servers = Array.isArray(shotConfig.webServer)
      ? shotConfig.webServer
      : shotConfig.webServer
        ? [shotConfig.webServer]
        : []
    expect(servers.length).toBeGreaterThan(0)
    for (const server of servers) {
      expect(server.cwd).toBe(repoRoot)
    }
    expect(pinWebServerCwd({ command: 'echo ok', url: 'http://127.0.0.1:1' })).toEqual({
      command: 'echo ok',
      url: 'http://127.0.0.1:1',
      cwd: repoRoot,
    })
  })
})
