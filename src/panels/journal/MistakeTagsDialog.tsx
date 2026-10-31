// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui, Trans } from '@lingui/react/macro'
import { Pencil } from 'lucide-react'
import { useState } from 'react'
import { MAX_TAG_NAME, type LedgerAction, type Tag, type TripReview } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { IconButton } from '../../ui/IconButton'
import { TextInput } from '../../ui/TextInput'
import { ConfirmButton } from '../ledger-tables/ConfirmButton'
import { mistakeTags, tagNameError, tagUsage } from './trip-review-view'
import type { LedgerOutcome } from '../../ledger/outcome'

// 错误类型管理（#576，决策记录 0027）：建、改名、删。错误类型是用户自己建的清单（追高、没止损……），复盘里多选；
// 删掉时台账把复盘里指着它的引用一并清掉（tag.delete），所以删之前写明有几份复盘在用。全部经 ledgerAction。
// 名字的校验在 trip-review-view.ts（同组不重名、不分大小写），台账收不下的原因（act 的失败信息）也写在窗里。

export function MistakeTagsDialog({
  tags,
  reviews,
  onClose,
  act,
}: {
  tags: readonly Tag[]
  reviews: readonly TripReview[]
  onClose: () => void
  act: (action: LedgerAction) => LedgerOutcome
}) {
  const { t } = useLingui()
  const list = mistakeTags(tags)
  const [name, setName] = useState('')
  // 正在改名的那个错误类型和它的新名字
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const create = () => {
    const problem = tagNameError(name, tags)
    if (problem) return setError(problem)
    const result = act({ type: 'tag.create', name: name.trim(), group: 'mistake' })
    if (result.ok) {
      setName('')
      setError(null)
    } else setError(result.message)
  }
  const rename = () => {
    if (!renaming) return
    const problem = tagNameError(renaming.name, tags, renaming.id)
    if (problem) return setError(problem)
    const result = act({ type: 'tag.update', id: renaming.id, patch: { name: renaming.name.trim() } })
    if (result.ok) {
      setRenaming(null)
      setError(null)
    } else setError(result.message)
  }
  const remove = (tag: Tag) => {
    const result = act({ type: 'tag.delete', id: tag.id })
    setError(result.ok ? null : result.message)
  }

  return (
    <ConsoleDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t`错误类型`}
      description={t`建、改名、删除你自己的错误类型。`}
      width={460}
      footer={
        <>
          <span className="k-spacer" />
          <Button variant="primary" onClick={onClose}>
            <Trans>完成</Trans>
          </Button>
        </>
      }
    >
      <div className="k-dlg-body kc-jr-form">
        <p className="kc-jr-form-note">
          <Trans>
            错误类型是你自己的清单（追高、没止损……），在每一笔的复盘里多选。删掉一个，所有复盘里就不再带它。
          </Trans>
        </p>
        <form
          className="kc-jr-tag-new"
          onSubmit={(event) => {
            event.preventDefault()
            create()
          }}
        >
          <TextInput
            aria-label={t`新错误类型的名字`}
            placeholder={t`新错误类型，如：追高`}
            maxLength={MAX_TAG_NAME}
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              setError(null)
            }}
          />
          <Button type="submit" variant="primary">
            <Trans>添加</Trans>
          </Button>
        </form>
        {error && (
          <p className="kc-jr-error" role="alert">
            {error}
          </p>
        )}
        {list.length === 0 ? (
          <p className="kc-jr-form-note">
            <Trans>还没有错误类型。</Trans>
          </p>
        ) : (
          <ul className="kc-jr-tag-list" aria-label={t`错误类型清单`}>
            {list.map((tag) => {
              const used = tagUsage(tag.id, reviews)
              return (
                <li key={tag.id} className="kc-jr-tag-row">
                  {renaming?.id === tag.id ? (
                    <form
                      className="kc-jr-tag-edit"
                      onSubmit={(event) => {
                        event.preventDefault()
                        rename()
                      }}
                    >
                      <TextInput
                        aria-label={t`「${tag.name}」的新名字`}
                        autoFocus
                        maxLength={MAX_TAG_NAME}
                        value={renaming.name}
                        onChange={(event) => {
                          setRenaming({ id: tag.id, name: event.target.value })
                          setError(null)
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            // 只收起改名，不把整个对话框关掉
                            event.stopPropagation()
                            setRenaming(null)
                            setError(null)
                          }
                        }}
                      />
                      <Button type="submit" size="sm" variant="primary">
                        <Trans>保存</Trans>
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => {
                          setRenaming(null)
                          setError(null)
                        }}
                      >
                        <Trans>取消</Trans>
                      </Button>
                    </form>
                  ) : (
                    <>
                      <span className="kc-jr-tag-name">{tag.name}</span>
                      <small className="kc-jr-tag-used">{used > 0 ? t`${used} 笔复盘在用` : t`没人用`}</small>
                      <IconButton
                        label={t`改名：${tag.name}`}
                        onClick={() => {
                          setRenaming({ id: tag.id, name: tag.name })
                          setError(null)
                        }}
                      >
                        <Pencil />
                      </IconButton>
                      <ConfirmButton
                        label={t`删除：${tag.name}`}
                        confirmLabel={t`确认删除「${tag.name}」？`}
                        onConfirm={() => remove(tag)}
                      >
                        <Trans>删除</Trans>
                      </ConfirmButton>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </ConsoleDialog>
  )
}
