// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { checkForUpdate, compareVersions, newestRelease, parseVersion, RELEASES_API } from './update-check'

const release = (tag: string, extra: Record<string, unknown> = {}) => ({
  tag_name: tag,
  html_url: `https://github.com/XartLab/KATANAview/releases/tag/${tag}`,
  body: `notes ${tag}`,
  prerelease: true,
  draft: false,
  published_at: '2026-10-22T21:02:04Z',
  ...extra,
})

const reply = (status: number, body: unknown) => async () =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })

describe('版本号比较', () => {
  it('认 x.y.z、带 v 的标签、预发布段与构建元数据；其余不认', () => {
    expect(parseVersion('v0.2.0')?.core).toEqual([0, 2, 0])
    expect(parseVersion('1.0.0-rc.1+build.5')?.pre).toEqual(['rc', '1'])
    for (const bad of ['nightly', '1.2', 'v1.2.x', '', 'release-1.2.3']) expect(parseVersion(bad)).toBeNull()
  })

  it('先比 x.y.z，按数字而不是按字典序：0.10.0 比 0.9.0 新', () => {
    expect(compareVersions('0.10.0', '0.9.0')).toBe(1)
    expect(compareVersions('v0.2.0', '0.2.0')).toBe(0)
    expect(compareVersions('0.2.0', '0.2.1')).toBe(-1)
  })

  it('预发布比同号的正式版旧；预发布段按 semver 排：rc.2 < rc.10，数字段 < 字母段，段少的旧', () => {
    expect(compareVersions('1.0.0-rc.1', '1.0.0')).toBe(-1)
    expect(compareVersions('1.0.0-rc.2', '1.0.0-rc.10')).toBe(-1)
    expect(compareVersions('1.0.0-1', '1.0.0-alpha')).toBe(-1)
    expect(compareVersions('1.0.0-alpha', '1.0.0-alpha.1')).toBe(-1)
  })
})

describe('从发布列表里取最新的', () => {
  it('不按列表的顺序，按版本取最大的；草稿、标签读不懂的、链接不在 github.com 的不算', () => {
    const picked = newestRelease([
      release('v0.2.0'),
      release('v0.10.0'),
      release('v0.11.0', { draft: true }),
      release('nightly'),
      release('v0.12.0', { html_url: 'https://evil.example/x' }),
      null,
      'x',
    ])
    expect(picked?.version).toBe('0.10.0')
    expect(picked?.prerelease).toBe(true)
    expect(picked?.notes).toBe('notes v0.10.0')
    expect(picked?.publishedAt).toBe(Date.parse('2026-10-22T21:02:04Z'))
  })

  it('没有可用的发布是 null', () => {
    expect(newestRelease([])).toBeNull()
    expect(newestRelease([release('nightly')])).toBeNull()
  })
})

describe('检查更新', () => {
  it('有新版：返回新版的版本、链接、更新说明', async () => {
    const result = await checkForUpdate('0.2.0', { fetchImpl: reply(200, [release('v0.3.0'), release('v0.2.0')]) })
    expect(result).toMatchObject({ kind: 'newer', release: { version: '0.3.0', notes: 'notes v0.3.0' } })
  })

  it('同版本是已是最新；本机比发布的还新是 ahead', async () => {
    const list = [release('v0.2.0'), release('v0.1.0')]
    expect((await checkForUpdate('0.2.0', { fetchImpl: reply(200, list) })).kind).toBe('latest')
    expect((await checkForUpdate('0.3.0', { fetchImpl: reply(200, list) })).kind).toBe('ahead')
  })

  it('一条发布都没有：none，不造数据', async () => {
    expect(await checkForUpdate('0.2.0', { fetchImpl: reply(200, []) })).toEqual({ kind: 'none' })
  })

  it('读 /releases 列表（不是 /releases/latest：预发布不在 latest 里）', async () => {
    let url = ''
    await checkForUpdate('0.2.0', {
      fetchImpl: async (input) => {
        url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        return new Response('[]')
      },
    })
    expect(url).toBe(RELEASES_API)
    expect(url).toContain('/releases?')
    expect(url).not.toContain('/latest')
  })

  it('离线不发请求', async () => {
    let called = false
    const result = await checkForUpdate('0.2.0', {
      online: false,
      fetchImpl: async () => {
        called = true
        return new Response('[]')
      },
    })
    expect(result).toEqual({ kind: 'failed', reason: 'offline' })
    expect(called).toBe(false)
  })

  it('各种失败都是带原因的结果，不抛', async () => {
    const throwing = (name: string) => async () => {
      const error = new Error('boom')
      error.name = name
      throw error
    }
    expect(await checkForUpdate('0.2.0', { fetchImpl: throwing('TypeError') })).toEqual({
      kind: 'failed',
      reason: 'unreachable',
    })
    expect(await checkForUpdate('0.2.0', { fetchImpl: throwing('TimeoutError') })).toEqual({
      kind: 'failed',
      reason: 'timeout',
    })
    expect(await checkForUpdate('0.2.0', { fetchImpl: reply(403, {}) })).toEqual({ kind: 'failed', reason: 'limited' })
    expect(await checkForUpdate('0.2.0', { fetchImpl: reply(429, {}) })).toEqual({ kind: 'failed', reason: 'limited' })
    expect(await checkForUpdate('0.2.0', { fetchImpl: reply(404, {}) })).toEqual({ kind: 'failed', reason: 'missing' })
    expect(await checkForUpdate('0.2.0', { fetchImpl: reply(502, {}) })).toEqual({
      kind: 'failed',
      reason: 'status',
      status: 502,
    })
    expect(await checkForUpdate('0.2.0', { fetchImpl: reply(200, 'not json') })).toEqual({
      kind: 'failed',
      reason: 'unreadable',
    })
    expect(await checkForUpdate('0.2.0', { fetchImpl: reply(200, { message: 'x' }) })).toEqual({
      kind: 'failed',
      reason: 'unreadable',
    })
    expect(await checkForUpdate('0.2.0', { fetchImpl: reply(200, [release('nightly')]) })).toEqual({
      kind: 'failed',
      reason: 'unreadable',
    })
  })

  it('请求在 10 秒内没回应会超时：signal 带超时，调用方的取消也算', async () => {
    let signal: AbortSignal | undefined
    const control = new AbortController()
    await checkForUpdate('0.2.0', {
      signal: control.signal,
      fetchImpl: async (_input, init) => {
        signal = init?.signal ?? undefined
        return new Response('[]')
      },
    })
    expect(signal?.aborted).toBe(false)
    control.abort()
    expect(signal?.aborted).toBe(true)
  })
})
