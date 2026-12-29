// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { plural } from '@lingui/core/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState } from 'react'
import { alertMirror } from '../../connections/service/alerts-mirror'
import { log } from '../../logging/log'
import { formatFileStamp } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { TextInput } from '../../ui/TextInput'
import { collectCategory, collectedCount } from '../../workspace/backup/backup-sources'
import { backupFileName, CATEGORY_IDS, SECRET_CATEGORIES, type CategoryId } from '../../workspace/backup/backup-format'
import { createBackup, type Context } from '../../workspace/backup/import-session'
import { APP_VERSION } from '../app-info'
import { useLocalService } from '../connections/LocalServiceStatus'
import { categoryName, serviceErrorText } from './backup-texts'
import { CheckRow } from './CheckRow'

// 备份：一类一行，勾要带的，右边写本机现在有几条；读不到的（本机服务没连上）勾不了。密钥默认不勾，勾了要给口令（至少 8 个字符，
// 依据见 packages/service/src/backup/envelope.ts），值由本机服务加密后进包。流程照 TSP 的 Backup.tsx（勾类别 → 生成 → 下载；MIT，读取提交 ef7a9c9）。

type Availability = { state: 'loading' } | { state: 'ok'; count: number } | { state: 'offline' | 'absent' }

/** 口令至少 8 个字符，跟本机服务的下限（envelope.ts 的 MIN_PASSPHRASE）一致。 */
const MIN_PASSPHRASE = 8

function download(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function BackupSection({ context }: { context: Context }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const service = useLocalService()
  const [selected, setSelected] = useState<ReadonlySet<CategoryId>>(
    () => new Set(CATEGORY_IDS.filter((id) => !SECRET_CATEGORIES.has(id))),
  )
  const [available, setAvailable] = useState<Partial<Record<CategoryId, Availability>>>({})
  const [passphrase, setPassphrase] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)

  // 条数跟着本机变：存档变了、服务连上或断开、窗口回到前台时重读（服务里的几类别的窗口改了这里收不到通知）。
  const workspaces = useSelector(context.controller.store, (state) => state.workspace.workspaces)
  const prefs = useSelector(context.controller.store, (state) => state.prefs)
  const alerts = useSelector(alertMirror.store, (state) => state.rev)
  // 自己导入的提示音在本机的 IndexedDB 里，备份只带得走偏好里记的文件名。
  const hasMySounds = Object.values(prefs.soundEvents).some((choice) => choice.file)
  const [focusCount, setFocusCount] = useState(0)
  useEffect(() => {
    const refresh = () => setFocusCount((count) => count + 1)
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])
  useEffect(() => {
    let live = true
    for (const id of CATEGORY_IDS) {
      if (SECRET_CATEGORIES.has(id)) continue
      void collectCategory(context, id).then((collected) => {
        if (!live) return
        setAvailable((current) => ({
          ...current,
          [id]: collected.ok
            ? { state: 'ok', count: collectedCount(id, collected.items) }
            : { state: collected.reason === 'absent' ? 'absent' : 'offline' },
        }))
      })
    }
    return () => {
      live = false
    }
  }, [context, service.status, workspaces, prefs, alerts, focusCount])

  const secretsReady = service.status === 'connected'
  const usable = (id: CategoryId) => {
    if (SECRET_CATEGORIES.has(id)) return secretsReady
    const state = available[id]
    return state?.state === 'ok' && state.count > 0
  }
  const chosen = CATEGORY_IDS.filter((id) => selected.has(id) && usable(id))
  const withSecrets = chosen.some((id) => SECRET_CATEGORIES.has(id))
  const shortPassphrase = withSecrets && passphrase.length < MIN_PASSPHRASE
  const toggle = (id: CategoryId, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  const generate = async () => {
    setBusy(true)
    setMessage(null)
    const now = Date.now()
    try {
      const made = await createBackup(context, chosen, now, {
        appVersion: APP_VERSION,
        ...(withSecrets ? { passphrase } : {}),
      })
      const failed = made.missing.find((item) => item.error)
      if (failed) {
        setMessage({ text: t`没生成：${categoryName(failed.id)}，${serviceErrorText(failed.error!)}`, bad: true })
        return
      }
      const name = backupFileName(formatFileStamp(now, zone))
      download(name, made.zip)
      const total = made.counts.reduce((sum, item) => sum + item.count, 0)
      const done = t`已生成 ${name}，${plural(total, { other: '# 项' })}`
      const skipped = made.skippedPages.join(t`、`)
      setMessage({
        text: skipped ? t`${done}。网址里有密钥、没写进备份的自建页面：${skipped}` : done,
        bad: false,
      })
      setPassphrase('')
      log.info('workspace', `生成备份：${name}，${made.counts.map((item) => `${item.id} ${item.count}`).join('，')}`)
    } catch (error) {
      setMessage({ text: t`没生成：${error instanceof Error ? error.message : String(error)}`, bad: true })
    } finally {
      setBusy(false)
    }
  }

  const valueOf = (id: CategoryId) => {
    if (SECRET_CATEGORIES.has(id)) return secretsReady ? t`加密` : t`本机服务没连上`
    const state = available[id]
    if (!state || state.state === 'loading') return t`读取中…`
    if (state.state !== 'ok') return state.state === 'offline' ? t`本机服务没连上` : t`没有`
    if (id === 'ledger') return t`${plural(state.count, { other: '# 个账户' })}`
    if (id === 'prefs') return t`${plural(state.count, { other: '# 组' })}`
    return t`${plural(state.count, { other: '# 项' })}`
  }

  return (
    <section className="kc-bk-section" aria-labelledby="kc-bk-backup">
      <h4 id="kc-bk-backup">{t`备份`}</h4>
      <div className="kc-bk-card" role="group" aria-label={t`备份的类别`}>
        {CATEGORY_IDS.map((id) => (
          <CheckRow
            key={id}
            label={categoryName(id)}
            value={valueOf(id)}
            note={id === 'prefs' && hasMySounds ? t`不含自己导入的提示音文件` : undefined}
            checked={selected.has(id) && usable(id)}
            disabled={!usable(id)}
            onChange={(on) => toggle(id, on)}
          />
        ))}
        {withSecrets && (
          <label className="kc-bk-row">
            <span className="kc-bk-row-label">
              {t`备份口令`}
              <small>{shortPassphrase ? t`至少 8 个字符` : t`导入时要用，忘了就解不开`}</small>
            </span>
            <TextInput
              size="sm"
              type="password"
              autoComplete="new-password"
              value={passphrase}
              aria-invalid={shortPassphrase && passphrase !== '' ? true : undefined}
              onChange={(event) => setPassphrase(event.target.value)}
            />
          </label>
        )}
      </div>
      <div className="kc-bk-actions">
        <Button
          variant="primary"
          size="sm"
          pending={busy}
          disabled={busy || chosen.length === 0 || shortPassphrase}
          onClick={() => void generate()}
        >
          {t`生成备份`}
        </Button>
        {message && (
          <span className={message.bad ? 'kc-bk-note is-bad' : 'kc-bk-note'} role="status">
            {message.text}
          </span>
        )}
      </div>
    </section>
  )
}
