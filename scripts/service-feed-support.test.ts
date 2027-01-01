// SPDX-License-Identifier: AGPL-3.0-only
import { access, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { startServiceFor, type TestService } from '../e2e/service-feed-support'

const ORIGIN = 'http://127.0.0.1:5330'
const NOW = Date.parse('2026-10-23T07:30:00Z')

const started: TestService[] = []
const extraDirs: string[] = []

afterEach(async () => {
  await Promise.all(started.splice(0).map((service) => service.stop('SIGKILL')))
  await Promise.all(extraDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const exists = async (path: string) => {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

describe('startServiceFor 交接文件隔离（#3161）', () => {
  it('并行起多个临时服务时各自使用独立交接文件，建车道不串 401，停止其一不删其余交接文件', async () => {
    const services = await Promise.all([startServiceFor(ORIGIN), startServiceFor(ORIGIN), startServiceFor(ORIGIN)])
    started.push(...services)

    const files = services.map((service) => service.handoffFile)
    const urls = services.map((service) => service.handoff.url)
    const tokens = services.map((service) => service.handoff.token)
    expect(new Set(files).size).toBe(3)
    expect(new Set(urls).size).toBe(3)
    expect(new Set(tokens).size).toBe(3)

    // 三个服务用各自的管理 token 建车道都必须成功（共用交接文件时会连到别人的服务回 401）。
    const lanes = await Promise.all(services.map((service) => service.lane(NOW)))
    expect(new Set(lanes.map((lane) => lane.endpoint.url)).size).toBe(3)

    const first = services[0]!
    const second = services[1]!
    const third = services[2]!
    await first.stop('SIGKILL')

    expect(await exists(first.handoffFile)).toBe(false)
    expect(await exists(dirname(first.handoffFile))).toBe(false)
    expect(await exists(second.handoffFile)).toBe(true)
    expect(await exists(third.handoffFile)).toBe(true)

    // 停止第一个服务后，其余服务仍能正常建车道。
    const laneAfter = await second.lane(NOW + 1000)
    expect(laneAfter.endpoint.url).toBe(second.handoff.url)
  }, 30_000)

  it('显式传入 KATANA_SERVICE_HANDOFF 时按调用方路径写交接文件，停服务只删该文件不删父目录', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'katana-explicit-handoff-'))
    extraDirs.push(dir)
    const custom = join(dir, 'custom.json')
    const service = await startServiceFor(ORIGIN, { KATANA_SERVICE_HANDOFF: custom })
    started.push(service)

    expect(service.handoffFile).toBe(custom)
    expect(await exists(custom)).toBe(true)

    await service.stop('SIGKILL')
    expect(await exists(custom)).toBe(false)
    expect(await exists(dir)).toBe(true)
  }, 30_000)
})
