// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useState, type MouseEvent } from 'react'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { usePanelHost } from '../kit/host'
import { readAccounts } from '../ledger-tables/ledger-view'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import { FormMessage } from '../ledger-tables/FormMessage'
import { DraftFacts } from './DraftFacts'
import { cashText, changeText, type Draft } from './limit-up-model'

/** 确认框里的一张：draft 是人正看着的那一版，确认时带的就是它的版本号。 */
type Item = { draft: Draft; picked: boolean; changed: boolean; note: string | null; done: boolean }

/**
 * 逐张列明再下单。一打开先让服务核对一遍（重取行情与表）；下单时服务还会再核对，有变化的不下，回到这里取消勾选、写明变了什么，
 * 要人重新看过、重新勾上再点。确认只认真人产生的点击（isTrusted），脚本派发的点击不算。
 */
export function ConfirmDialog({ drafts, onClose }: { drafts: readonly Draft[]; onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const [items, setItems] = useState<readonly Item[] | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  /** 让服务重新核对还没下的那些，跟人看过的那一版比。 */
  const review = async (seen: readonly Item[]): Promise<{ items: Item[] } | { message: string }> => {
    const open = seen.filter((item) => !item.done)
    const answer = await host.execution.limitUp.review(open.map((item) => item.draft.id))
    if (!answer.ok) return { message: answer.message }
    const fresh = new Map(answer.drafts.map((draft) => [draft.id, draft]))
    const failed = new Map(answer.failed.map((item) => [item.draft, item.message]))
    return {
      items: seen.map((item): Item => {
        if (item.done) return item
        const draft = fresh.get(item.draft.id)
        const reason = failed.get(item.draft.id)
        if (draft?.state !== 'draft') return { ...item, picked: false, done: true, note: t`这张已经不能下了` }
        const changed = draft.version !== item.draft.version
        const picked = item.picked && !changed && reason === undefined
        return { ...item, draft, changed, picked, note: reason ?? item.note }
      }),
    }
  }
  const show = (result: Awaited<ReturnType<typeof review>>) => {
    if ('items' in result) setItems(result.items)
    else setMessage(result.message)
  }
  const start = useEffectEvent(() =>
    review(drafts.map((draft) => ({ draft, picked: true, changed: false, note: null, done: false }))),
  )
  const shown = useEffectEvent(show)
  useEffect(() => {
    let live = true
    void start().then((result) => {
      if (live) shown(result)
    })
    return () => {
      live = false
    }
  }, [])

  const chosen = items?.filter((item) => item.picked && !item.done) ?? []
  const total = cashText(chosen.reduce((sum, item) => sum + Number(item.draft.ticket.cash), 0))

  const confirm = async (event: MouseEvent) => {
    if (!event.nativeEvent.isTrusted || items === null || busy) return
    setBusy(true)
    setMessage(null)
    const answer = await host.execution.limitUp.confirm(
      chosen.map((item) => ({ draft: item.draft.id, version: item.draft.version })),
    )
    if (answer.ok) {
      const results = new Map(answer.items.map((item) => [item.draft, item]))
      const next = items.map((item): Item => {
        const result = results.get(item.draft.id)
        if (!result) return item
        if (result.result === 'placed') return { ...item, done: true, picked: false, note: t`已下到模拟账户` }
        return { ...item, picked: false, note: result.message ?? null }
      })
      if (next.every((item) => item.done)) {
        onClose()
        return
      }
      // 下成的先记下：核对没连上时也不会再把它们当没下过。
      setItems(next)
      show(await review(next))
    } else setMessage(answer.message)
    setBusy(false)
  }

  const count = chosen.length
  const accounts = useLedgerRead(readAccounts)
  return (
    <ConsoleDialog
      open
      plain
      width={680}
      title={t`确认打板草稿`}
      description={t`逐张看过再点。只进本机 A 股模拟账户。`}
      className="kc-lt-dialog kc-lu-confirm"
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <div className="kc-lu-confirm-body">
        {items === null ? (
          <p className="kc-lu-dim" role="status">
            {message ?? t`正在重新取最新价和选票的表…`}
          </p>
        ) : (
          <ul className="kc-lu-drafts">
            {items.map((item) => {
              const { name } = item.draft
              const account = accounts.find((entry) => entry.id === item.draft.account)?.name ?? item.draft.account
              const number = item.draft.id.slice(0, 8)
              return (
                <li
                  key={item.draft.id}
                  aria-label={name}
                  className={item.changed && !item.done ? 'is-changed' : undefined}
                >
                  <Checkbox
                    checked={item.picked}
                    disabled={item.done || busy}
                    label={t`下 ${name}`}
                    onChange={(picked) =>
                      setItems(items.map((entry) => (entry.draft.id === item.draft.id ? { ...entry, picked } : entry)))
                    }
                  />
                  <div className="kc-lu-grow">
                    <DraftFacts draft={item.draft} />
                    <p className="kc-lu-dim">{t`下到模拟盘 · ${account} · 单号 ${number}`}</p>
                    {item.changed && !item.done && (
                      <p className="kc-lu-warn" role="alert">
                        {t`跟你刚才看的不一样了，看过再勾上：`}
                        {item.draft.changes.map(changeText).join(' · ')}
                      </p>
                    )}
                    {!item.draft.picked && !item.done && (
                      <p className="kc-lu-warn">{t`这只票现在已经不符合写它的规则`}</p>
                    )}
                    {item.note !== null && <p className={item.done ? 'kc-lu-dim' : 'kc-lu-warn'}>{item.note}</p>}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
        <p className="kc-lu-dim">{t`封着的时候只排队、不成交，打开了才成交。15:00 还没成交的自动撤掉。`}</p>
        {items !== null && <FormMessage text={message} bad />}
      </div>
      <div className="k-dlg-foot">
        <Button onClick={onClose}>{t`先不下`}</Button>
        <Button variant="primary" disabled={count === 0} pending={busy} onClick={(event) => void confirm(event)}>
          {count === 0 ? t`没有勾选` : t`确认下 ${plural(count, { other: '# 张' })} · 占用 ${total} 元`}
        </Button>
      </div>
    </ConsoleDialog>
  )
}
