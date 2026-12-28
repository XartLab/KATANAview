// SPDX-License-Identifier: AGPL-3.0-only
// 备份里的密钥（#2925）：口令往返、包里没有明文、口令错、同名、按批次撤回、信封版本不对或参数超限。scrypt 参数压小（正式参数见 envelope.ts）。
import { describe, expect, it } from 'vite-plus/test'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { createUnavailableVault } from '../secrets/vault.ts'
import { createSecretsBackup } from './service.ts'

const PASS = 'correct horse'

function machine() {
  const vault = createMemoryVault()
  let n = 0
  const backup = createSecretsBackup({
    vault,
    scrypt: { N: 1024, r: 8, p: 1 },
    newBatch: () => `00000000000${++n}`,
  })
  return { vault, backup }
}

describe('密钥的口令信封', () => {
  it('导出的信封里没有明文；在另一份空的保险箱里用同一个口令导入能还原', async () => {
    const from = machine()
    from.vault.write('source-my-indices', { token: 'tok-SECRET-123' })
    from.vault.write('alert-dest-d00000001', { url: 'https://hooks.example.com/SECRET' })
    const exported = await from.backup.export(PASS)
    expect(exported.count).toBe(2)
    expect(exported.envelope).toEqual({ format: 'katana-secrets', version: 1 })
    expect(exported.file).not.toContain('SECRET')

    const to = machine()
    expect(await to.backup.inspect(exported.file, undefined)).toEqual({ locked: true })
    expect(await to.backup.inspect(exported.file, PASS)).toEqual({
      items: [
        { name: 'alert-dest-d00000001', state: 'new' },
        { name: 'source-my-indices', state: 'new' },
      ],
    })
    const applied = await to.backup.apply(exported.file, PASS, ['source-my-indices', 'alert-dest-d00000001'])
    expect(applied.written).toEqual([
      { name: 'source-my-indices', op: 'created' },
      { name: 'alert-dest-d00000001', op: 'created' },
    ])
    expect(to.vault.read('source-my-indices')).toEqual({ ok: true, value: { token: 'tok-SECRET-123' } })
  })

  it('口令错：识别与应用都回 bad_passphrase，保险箱不动', async () => {
    const from = machine()
    from.vault.write('source-a', { token: 't' })
    const { file } = await from.backup.export(PASS)
    const to = machine()
    await expect(to.backup.inspect(file, 'wrong horse')).rejects.toMatchObject({ code: 'bad_passphrase' })
    await expect(to.backup.apply(file, 'wrong horse', ['source-a'])).rejects.toMatchObject({ code: 'bad_passphrase' })
    expect(to.vault.list()).toEqual([])
  })

  it('导出必须给口令，且不短于 8 个字符；保险箱用不了就说用不了', async () => {
    const { backup } = machine()
    await expect(backup.export(undefined)).rejects.toMatchObject({ code: 'passphrase_required' })
    await expect(backup.export('short')).rejects.toMatchObject({ code: 'passphrase_short' })
    const none = createSecretsBackup({ vault: createUnavailableVault({ id: 'x', message: 'x' }) })
    await expect(none.export(PASS)).rejects.toMatchObject({ code: 'vault_unavailable', status: 503 })
  })

  it('只写选中的；内容相同的不写；撤回按批次：新加的删掉、换掉的换回，撤过一次就没有了', async () => {
    const from = machine()
    from.vault.write('source-a', { token: 'new' })
    from.vault.write('source-b', { token: 'b' })
    from.vault.write('source-c', { token: 'same' })
    const { file } = await from.backup.export(PASS)
    const to = machine()
    to.vault.write('source-a', { token: 'old' })
    to.vault.write('source-c', { token: 'same' })
    expect(await to.backup.inspect(file, PASS)).toEqual({
      items: [
        { name: 'source-a', state: 'changed' },
        { name: 'source-b', state: 'new' },
        { name: 'source-c', state: 'same' },
      ],
    })
    const kept = await to.backup.apply(file, PASS, ['source-b', 'source-c'])
    expect(kept.written).toEqual([{ name: 'source-b', op: 'created' }])
    expect(to.vault.read('source-a')).toEqual({ ok: true, value: { token: 'old' } })
    const replaced = await to.backup.apply(file, PASS, ['source-a'])
    expect(replaced.written).toEqual([{ name: 'source-a', op: 'replaced' }])
    expect(to.vault.list().filter((name) => !name.startsWith('backup-'))).toEqual(['source-a', 'source-b', 'source-c'])
    expect(to.vault.read(`backup-undo-${replaced.batch}`).ok).toBe(true)

    expect(to.backup.undo(replaced.batch)).toEqual({ restored: 1, failed: [] })
    expect(to.vault.read('source-a')).toEqual({ ok: true, value: { token: 'old' } })
    // 全部放回过：再撤一次照样算成；快照里不再有任何值。
    expect(to.backup.undo(replaced.batch)).toEqual({ restored: 0, failed: [] })
    expect(to.vault.read(`backup-undo-${replaced.batch}`)).toEqual({ ok: true, value: {} })
    expect(() => to.backup.undo('000000000000')).toThrow(expect.objectContaining({ code: 'no_undo' }))

    to.backup.undo(kept.batch)
    expect(to.vault.list().filter((name) => !name.startsWith('backup-'))).toEqual(['source-a', 'source-c'])
  })

  it('有一项放不回去：快照只留这一项，修好再撤能放回', async () => {
    const from = machine()
    from.vault.write('source-a', { token: 'new' })
    from.vault.write('source-b', { token: 'new' })
    const { file } = await from.backup.export(PASS)
    const to = machine()
    to.vault.write('source-a', { token: 'old-a' })
    to.vault.write('source-b', { token: 'old-b' })
    const { batch } = await to.backup.apply(file, PASS, ['source-a', 'source-b'])
    const write = to.vault.write
    to.vault.write = (name, value) => {
      if (name === 'source-b') throw new Error('disk')
      write(name, value)
    }
    expect(to.backup.undo(batch)).toEqual({ restored: 1, failed: ['source-b'] })
    to.vault.write = write
    expect(to.vault.read(`backup-undo-${batch}`)).toEqual({ ok: true, value: { 'source-b': { token: 'old-b' } } })
    expect(to.backup.undo(batch)).toEqual({ restored: 1, failed: [] })
    expect(to.vault.read('source-b')).toEqual({ ok: true, value: { token: 'old-b' } })
  })

  it('撤回用的名字不进备份，包里写了也不认', async () => {
    const from = machine()
    from.vault.write('backup-undo-000000000001', { x: null })
    from.vault.write('source-a', { token: 't' })
    const { file, count } = await from.backup.export(PASS)
    expect(count).toBe(1)
    const to = machine()
    expect(await to.backup.inspect(file, PASS)).toEqual({ items: [{ name: 'source-a', state: 'new' }] })
  })

  it('信封版本不对、scrypt 参数超出上限都按无效处理，不去算', async () => {
    const from = machine()
    from.vault.write('source-a', { token: 't' })
    const { file } = await from.backup.export(PASS)
    const envelope = JSON.parse(file) as Record<string, unknown>
    const to = machine()
    await expect(to.backup.inspect(JSON.stringify({ ...envelope, version: 2 }), PASS)).rejects.toMatchObject({
      code: 'invalid',
    })
    const huge = { ...envelope, kdf: { ...(envelope.kdf as object), N: 2 ** 24 } }
    await expect(to.backup.inspect(JSON.stringify(huge), PASS)).rejects.toMatchObject({ code: 'invalid' })
    await expect(to.backup.inspect('{', PASS)).rejects.toMatchObject({ code: 'invalid' })
  })
})
