// SPDX-License-Identifier: AGPL-3.0-only
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { buildBackup, buildBackupFiles, readBackup, sha256Hex, MAX_TOTAL_BYTES } from './backup-format'

// 包格式的金样例（#2925）：同一份输入打出的清单与各类文件跟 fixtures/backup-golden.json 逐字一样；
// 格式要改就改这份样例，审的人一眼看得到包里多了什么、少了什么。
const golden = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'backup-golden.json'), 'utf8')) as {
  createdAt: number
  appVersion: string
  input: {
    id: 'watchlists' | 'alerts' | 'secrets'
    items: unknown[]
    count?: number
    envelope?: { format: string; version: number }
  }[]
  manifest: unknown
  files: Record<string, unknown>
}

describe('备份包的格式', () => {
  it('清单与各类文件跟金样例一样（格式、版本、创建时刻、应用版本、每类条数与 SHA-256、密钥的信封）', async () => {
    const { manifest, files } = await buildBackupFiles({
      createdAt: golden.createdAt,
      appVersion: golden.appVersion,
      categories: golden.input,
    })
    expect(manifest).toEqual(golden.manifest)
    expect(Object.keys(files).sort()).toEqual(Object.keys(golden.files).sort())
    for (const [name, content] of Object.entries(golden.files))
      expect(JSON.parse(strFromU8(files[name]))).toEqual(content)
    // 清单里的哈希就是包里那个文件的字节的 SHA-256
    for (const entry of manifest.categories) expect(await sha256Hex(files[entry.file])).toBe(entry.sha256)
  })

  it('打成 ZIP 再读回来，每类都对得上', async () => {
    const { zip } = await buildBackup({
      createdAt: golden.createdAt,
      appVersion: golden.appVersion,
      categories: golden.input,
    })
    const read = await readBackup(zip)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.categories.map((item) => [item.id, item.status, item.count])).toEqual([
      ['watchlists', 'ok', 1],
      ['alerts', 'ok', 2],
      ['secrets', 'ok', 2],
    ])
    expect(read.manifest.encrypted).toEqual({ secrets: { format: 'katana-secrets', version: 1 } })
  })

  it('改过一类的文件：只有那一类标哈希不对，别的照常可读', async () => {
    const { zip } = await buildBackup({
      createdAt: golden.createdAt,
      appVersion: golden.appVersion,
      categories: golden.input,
    })
    const files = unzipSync(zip)
    const alerts = JSON.parse(strFromU8(files['alerts.json'])) as { items: { price: number }[] }
    alerts.items[0].price = 1
    files['alerts.json'] = strToU8(JSON.stringify(alerts, null, 2))
    const read = await readBackup(zipSync(files))
    if (!read.ok) throw new Error('应该认得这个包')
    expect(read.categories.find((item) => item.id === 'alerts')).toMatchObject({ status: 'hashMismatch' })
    expect(read.categories.find((item) => item.id === 'watchlists')).toMatchObject({ status: 'ok' })
  })

  it('清单列了而包里没有的文件标缺失；内容不是这一类（哈希也跟着改了）标读不出', async () => {
    const { zip } = await buildBackup({
      createdAt: golden.createdAt,
      appVersion: golden.appVersion,
      categories: golden.input,
    })
    const files = unzipSync(zip)
    delete files['secrets.json']
    const wrong = strToU8(JSON.stringify({ category: 'alerts', items: [] }))
    files['watchlists.json'] = wrong
    const manifest = JSON.parse(strFromU8(files['manifest.json'])) as { categories: { id: string; sha256: string }[] }
    manifest.categories.find((item) => item.id === 'watchlists')!.sha256 = await sha256Hex(wrong)
    files['manifest.json'] = strToU8(JSON.stringify(manifest))
    const read = await readBackup(zipSync(files))
    if (!read.ok) throw new Error('应该认得这个包')
    expect(read.categories.map((item) => [item.id, item.status])).toEqual([
      ['watchlists', 'invalid'],
      ['alerts', 'ok'],
      ['secrets', 'missing'],
    ])
  })

  it('不是我们的包、版本对不上、没有清单、不是 ZIP：整包不收，说清是哪一种', async () => {
    expect(await readBackup(strToU8('{"hello":1}'))).toEqual({ ok: false, reason: 'notZip' })
    expect(await readBackup(zipSync({ 'a.txt': strToU8('x') }))).toEqual({ ok: false, reason: 'noManifest' })
    const other = zipSync({ 'manifest.json': strToU8(JSON.stringify({ format: 'tick-config-backup', version: 1 })) })
    expect(await readBackup(other)).toEqual({ ok: false, reason: 'notBackup' })
    const newer = zipSync({
      'manifest.json': strToU8(
        JSON.stringify({ format: 'katana-config-backup', version: 2, createdAt: '', categories: [] }),
      ),
    })
    expect(await readBackup(newer)).toEqual({ ok: false, reason: 'version', version: 2 })
    const older = zipSync({
      'manifest.json': strToU8(
        JSON.stringify({ format: 'katana-config-backup', version: 0, createdAt: '', categories: [] }),
      ),
    })
    expect(await readBackup(older)).toEqual({ ok: false, reason: 'version', version: 0 })
  })

  it('解压总量超过上限的包不收（防压缩炸弹：按文件头里的原始大小判，不先解出来）', async () => {
    const { files } = await buildBackupFiles({
      createdAt: golden.createdAt,
      appVersion: golden.appVersion,
      categories: golden.input,
    })
    const big = new Uint8Array(MAX_TOTAL_BYTES + 1)
    const manifest = JSON.parse(strFromU8(files['manifest.json'])) as { categories: { id: string; sha256: string }[] }
    manifest.categories.find((item) => item.id === 'alerts')!.sha256 = await sha256Hex(big)
    const zip = zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), 'alerts.json': [big, { level: 9 }] })
    expect(await readBackup(zip)).toEqual({ ok: false, reason: 'tooLarge' })
  })
})
