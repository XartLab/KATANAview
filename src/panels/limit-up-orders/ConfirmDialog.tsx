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

/**
 * 确认框里的一张：draft 是人正看着的那一版，确认时带的就是它的版本号。
 * asked 点过确认、没等到回答；unknown 还没查到它的结果，查到以前不能再勾。
 */
type Item = {
  draft: Draft
  picked: boolean
  changed: boolean
  note: string | null
  done: boolean
  placed: boolean
  asked: boolean
  unknown: boolean
}

/**
 * 逐张列明再下单。一打开先让服务核对一遍（重取行情与表）；下单时服务还会再核对，有变化的不下，回到这里取消勾选、写明变了什么，
 * 要人重新看过、重新勾上再点。下完不自动关：写明下成了几张。断线时这次确认的结果未知，也不关，连上以后查到了再写。确认只认真人产生的点击（isTrusted），脚本派发的点击不算。
 */
export function ConfirmDialog({
  drafts,
  current,
  live,
  onClose,
}: {
  drafts: readonly Draft[]
  /** 服务最近推来的草稿：下没下成以它为准。 */
  current: readonly Draft[]
  live: boolean
  onClose: () => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const [seen, setItems] = useState<readonly Item[] | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** 最近一次核对给的一次性号：确认时带着，用一次就废。 */
  const [pass, setPass] = useState('')

  /** 服务说这张已经不是草稿了，就按它写的结果收尾。 */
  const settle = (item: Item, draft: Draft | undefined): Item => {
    if (item.done || draft?.state === 'draft') return item
    const over = { ...item, picked: false, done: true, unknown: false }
    if (draft?.state === 'placed')
      return { ...over, placed: true, note: item.asked ? t`连上以后查到了：已下到模拟账户` : t`已下到模拟账户` }
    if (draft?.state === 'placing') return { ...over, note: t`待核实：结果未知，先到委托里看` }
    return { ...over, note: t`这张已经不能下了` }
  }
  const items = seen?.map((item) => settle(item, current.find((draft) => draft.id === item.draft.id) ?? item.draft))

  /** 让服务重新核对还没下的那些，跟人看过的那一版比。 */
  const review = async (seen: readonly Item[]): Promise<{ items: Item[]; pass: string } | { message: string }> => {
    const open = seen.filter((item) => !item.done)
    const answer = await host.execution.limitUp.review(open.map((item) => item.draft.id))
    if (!answer.ok) return { message: answer.message }
    const fresh = new Map(answer.drafts.map((draft) => [draft.id, draft]))
    const failed = new Map(answer.failed.map((item) => [item.draft, item.message]))
    return {
      pass: answer.pass,
      items: seen.map((item): Item => {
        if (item.done) return item
        const draft = fresh.get(item.draft.id)
        const reason = failed.get(item.draft.id)
        if (draft?.state !== 'draft') return settle(item, draft)
        if (item.unknown)
          return { ...item, draft, unknown: false, note: t`连上以后看到的还是草稿，没看到下单。等几秒，看过再勾上` }
        const changed = draft.version !== item.draft.version
        const picked = item.picked && !changed && reason === undefined
        return { ...item, draft, changed, picked, note: reason ?? item.note }
      }),
    }
  }
  const show = (result: Awaited<ReturnType<typeof review>>) => {
    if ('items' in result) {
      setItems(result.items)
      setPass(result.pass)
    } else setMessage(result.message)
  }
  const start = useEffectEvent(() =>
    review(
      drafts.map((draft) => ({
        draft,
        picked: true,
        changed: false,
        note: null,
        done: false,
        placed: false,
        asked: false,
        unknown: false,
      })),
    ),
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

  const unknown = items?.some((item) => item.unknown) ?? false
  const ask = useEffectEvent(() => review(items ?? []))
  useEffect(() => {
    if (!live || !unknown) return
    let on = true
    void ask().then((result) => {
      if (on) shown(result)
    })
    return () => {
      on = false
    }
  }, [live, unknown])

  const cashOf = (list: readonly Item[]) =>
    cashText(list.reduce((sum, item) => sum + Number(item.draft.ticket.cash), 0))
  const chosen = items?.filter((item) => item.picked && !item.done) ?? []
  const total = cashOf(chosen)
  const placed = items?.filter((item) => item.placed) ?? []
  const finished = !busy && items !== undefined && items.every((item) => item.done)

  const confirm = async (event: MouseEvent) => {
    if (!event.nativeEvent.isTrusted || !items || busy || !live) return
    setBusy(true)
    setMessage(null)
    // 上一次断线留下的标记与话到此为止：这一次的结果按这一次的写
    const asking = items.map((item) => (item.picked && !item.done ? { ...item, asked: false, note: null } : item))
    setItems(asking)
    const answer = await host.execution.limitUp.confirm(
      pass,
      chosen.map((item) => ({ draft: item.draft.id, version: item.draft.version })),
    )
    if (answer.ok) {
      const results = new Map(answer.items.map((item) => [item.draft, item]))
      const next = asking.map((item): Item => {
        const result = results.get(item.draft.id)
        if (!result) return item
        if (result.result === 'placed') return settle(item, { ...item.draft, state: 'placed' })
        return { ...item, picked: false, note: result.message ?? null }
      })
      // 下成的先记下：核对没连上时也不会再把它们当没下过。
      setItems(next)
      if (next.some((item) => !item.done)) show(await review(next))
    } else if (answer.code === 'unknown') {
      const asked = new Set(chosen.map((item) => item.draft.id))
      setItems(
        asking.map((item) =>
          asked.has(item.draft.id)
            ? { ...item, picked: false, asked: true, unknown: true, note: t`这次结果未知` }
            : item,
        ),
      )
    } else setMessage(answer.message)
    setBusy(false)
  }

  const count = chosen.length
  const placedCash = cashOf(placed)
  const left = (items?.length ?? 0) - placed.length
  const warning = unknown
    ? live
      ? (message ?? t`正在查这次确认的结果…`)
      : t`连接断了，这次确认的结果未知。连上以后自动查，也可以到「下过的」里看；查到以前别再下。`
    : live
      ? message
      : t`连接断了，连上以前不能确认。`
  const result = !finished
    ? null
    : left === 0
      ? t`${plural(placed.length, { other: '# 张' })}已下到模拟账户，占用 ${placedCash} 元。成没成交看「下过的」。`
      : t`下了 ${plural(placed.length, { other: '# 张' })}，另外 ${plural(left, { other: '# 张' })}没有下成，原因写在上面。`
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
        {!items ? (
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
                    disabled={item.done || item.unknown || busy}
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
        {items && <FormMessage text={warning ?? result} bad={warning !== null} />}
      </div>
      <div className="k-dlg-foot">
        <Button variant={finished ? 'primary' : undefined} onClick={onClose}>
          {finished || unknown ? t`关上` : t`先不下`}
        </Button>
        {!finished && (
          <Button
            variant="primary"
            disabled={count === 0 || !live}
            pending={busy}
            onClick={(event) => void confirm(event)}
          >
            {count === 0 ? t`没有勾选` : t`确认下 ${plural(count, { other: '# 张' })} · 占用 ${total} 元`}
          </Button>
        )}
      </div>
    </ConsoleDialog>
  )
}
