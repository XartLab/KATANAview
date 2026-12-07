// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { plural } from '@lingui/core/macro'
import { Tag } from '@katana-ui/react'
import { Archive, KeyRound } from 'lucide-react'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState } from 'react'
import { log } from '../logging/log'
import { formatFileStamp } from '../time/format'
import { Button } from '../ui/Button'
import { Checkbox } from '../ui/Checkbox'
import { collectCategory, collectedCount } from '../workspace/backup/backup-sources'
import { CATEGORY_IDS, SECRET_CATEGORIES, type CategoryId } from '../workspace/backup/backup-format'
import { createBackup, type Context } from '../workspace/backup/import-session'
import { categoryHint, categoryName } from './backup-texts'
import { useLocalService } from './LocalServiceStatus'

// 备份：按类别勾，密钥与令牌默认不勾（勾了也只写名字与「需重填」占位）；每类右边写本机现在有几条，读不到的（本机服务没连上）勾不了并写原因。
// 照 TSP 的 Backup.tsx 的流程（勾类别 → 生成 → 下载；MIT，读取提交 ef7a9c9，2026-12-07），文件名带本机时刻，下载走浏览器。

type Availability = { state: 'loading' } | { state: 'ok'; count: number } | { state: 'offline' | 'absent' }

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
  const service = useLocalService()
  const [selected, setSelected] = useState<ReadonlySet<CategoryId>>(
    () => new Set(CATEGORY_IDS.filter((id) => !SECRET_CATEGORIES.has(id))),
  )
  const [available, setAvailable] = useState<Partial<Record<CategoryId, Availability>>>({})
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)

  // 每类现在有几条：本机的存档变了（别处加了工作区、自选、告警）、服务连上或断开、窗口回到前台时重读
  // （任务、规则、数据源、密钥在服务里，别的窗口改了它们这里收不到通知，回到前台再读一遍）。
  const workspaces = useSelector(context.controller.store, (state) => state.workspace.workspaces)
  const watchlists = useSelector(context.controller.store, (state) => state.prefs.watchlists)
  const alerts = useSelector(context.controller.store, (state) => state.prefs.alerts)
  const [focusCount, setFocusCount] = useState(0)
  useEffect(() => {
    const refresh = () => setFocusCount((count) => count + 1)
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])
  useEffect(() => {
    let live = true
    for (const id of CATEGORY_IDS)
      void collectCategory(context, id).then((collected) => {
        if (!live) return
        setAvailable((current) => ({
          ...current,
          [id]: collected.ok
            ? { state: 'ok', count: collectedCount(id, collected.items) }
            : { state: collected.reason },
        }))
      })
    return () => {
      live = false
    }
  }, [context, service.status, workspaces, watchlists, alerts, focusCount])

  // 读得到、而且有东西的类才能勾：一条都没有的类进包也只是个空文件。
  const usable = (id: CategoryId) => {
    const state = available[id]
    return state?.state === 'ok' && state.count > 0
  }
  const chosen = CATEGORY_IDS.filter((id) => selected.has(id) && usable(id))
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
      const made = await createBackup(context, chosen, now)
      const name = `katana-backup-${formatFileStamp(now)}.zip`
      download(name, made.zip)
      const total = made.counts.reduce((sum, item) => sum + item.count, 0)
      const kinds = made.counts.length
      setMessage({
        text: t`已生成 ${name}：${plural(kinds, { other: '# 类' })}，${plural(total, { other: '# 条' })}`,
        bad: false,
      })
      log.info('workspace', `生成备份：${name}，${made.counts.map((item) => `${item.id} ${item.count}`).join('，')}`)
    } catch (error) {
      setMessage({ text: t`没生成：${error instanceof Error ? error.message : String(error)}`, bad: true })
    } finally {
      setBusy(false)
    }
  }

  const countText = (id: CategoryId) => {
    const state = available[id]
    if (!state || state.state === 'loading') return t`读取中…`
    if (state.state !== 'ok') return state.state === 'offline' ? t`本机服务没连上` : t`这台本机没有`
    if (id === 'ledger') return t`${plural(state.count, { other: '# 个账户' })}`
    return t`${plural(state.count, { other: '# 条' })}`
  }

  return (
    <section className="kc-bk-section" aria-labelledby="kc-bk-backup">
      <header className="kc-bk-head">
        <h4 id="kc-bk-backup">{t`备份`}</h4>
        <p>{t`勾要备份的类别，生成一个 ZIP：清单里记每类的条数与 SHA-256，导入时逐类核对。`}</p>
      </header>
      <ul className="kc-bk-cats" aria-label={t`备份的类别`}>
        {CATEGORY_IDS.map((id) => {
          const secret = SECRET_CATEGORIES.has(id)
          const state = available[id]?.state ?? 'loading'
          return (
            <li key={id} className="kc-bk-cat" data-state={state} data-secret={secret || undefined}>
              <Checkbox
                checked={selected.has(id) && usable(id)}
                disabled={!usable(id)}
                onChange={(on) => toggle(id, on)}
              >
                <span className="kc-bk-cat-name">
                  {secret && <KeyRound aria-hidden size={12} />}
                  {categoryName(id)}
                </span>
              </Checkbox>
              <span className="kc-bk-cat-hint">{categoryHint(id)}</span>
              {secret && (
                <Tag tone="warn" outlined className="kc-bk-cat-tag">
                  {t`只导名字`}
                </Tag>
              )}
              <span
                className="kc-bk-cat-count"
                data-off={state === 'offline' || state === 'absent' || undefined}
                data-zero={
                  (available[id]?.state === 'ok' && (available[id] as { count: number }).count === 0) || undefined
                }
              >
                {countText(id)}
              </span>
            </li>
          )
        })}
      </ul>
      <footer className="kc-bk-actions">
        <Button variant="primary" disabled={busy || chosen.length === 0} onClick={() => void generate()}>
          <Archive aria-hidden size={14} />
          {busy ? t`正在生成…` : t`生成备份…`}
        </Button>
        {message && (
          <span className={message.bad ? 'kc-bk-note is-bad' : 'kc-bk-note is-ok'} role="status">
            {message.text}
          </span>
        )}
      </footer>
    </section>
  )
}
