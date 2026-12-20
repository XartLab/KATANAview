// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { parseScript } from '../../../analysis/script/definition'
import type { SavedScript } from '../../../analysis/script/library'
import { IconButton } from '../../../ui/IconButton'
import { Led } from '../../../ui/Led'

// 指标库的「我的脚本」（#182，照 TradingView 指标窗口的 My scripts）：存下来的指标脚本一行一个，点一下加到图上；
// 行上能改名（就地改，回车存、Esc 放弃）、删（点一下变成「确认删除」，再点才删）。跟内置指标的行同一套样子与键盘操作。

export function MyScripts({
  scripts,
  active,
  onChart,
  onActive,
  onAdd,
  onRename,
  onRemove,
}: {
  scripts: readonly SavedScript[]
  active: number
  /** 每份脚本在这张图上有几个。 */
  onChart: (saved: SavedScript) => number
  onActive: (index: number) => void
  onAdd: (saved: SavedScript) => void
  onRename: (saved: SavedScript, name: string) => string | null
  onRemove: (saved: SavedScript) => void
}) {
  const { t } = useLingui()
  const [editing, setEditing] = useState<{ id: string; name: string; error: string | null } | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const title = t`我的脚本`
  const commit = (saved: SavedScript) => {
    if (!editing) return
    const error = onRename(saved, editing.name)
    setEditing(error ? { ...editing, error } : null)
  }
  return (
    <>
      <div className="k-label kc-ib-head">
        {title}
        <span>{scripts.length}</span>
      </div>
      <div role="listbox" aria-label={title}>
        {scripts.map((saved, index) => {
          const check = parseScript(saved.script)
          const count = onChart(saved)
          const renaming = editing?.id === saved.id
          return (
            <div
              key={saved.id}
              role="option"
              aria-selected={index === active}
              aria-label={saved.name}
              className="kc-ib-row"
              onMouseEnter={() => onActive(index)}
              onClick={(event) => {
                // 行上的按钮与改名框各管各的；行上别处（含「添加」）一点就加到图上。
                if (renaming || (event.target as Element).closest('button, input')) return
                onAdd(saved)
              }}
            >
              <span className="kc-ib-main">
                {renaming ? (
                  <input
                    className="kc-ib-rename"
                    aria-label={t`新名字`}
                    autoFocus
                    value={editing.name}
                    onChange={(event) => setEditing({ ...editing, name: event.target.value, error: null })}
                    onKeyDown={(event) => {
                      event.stopPropagation()
                      if (event.key === 'Enter') commit(saved)
                      if (event.key === 'Escape') {
                        event.preventDefault()
                        setEditing(null)
                      }
                    }}
                  />
                ) : (
                  <b>
                    {saved.name}
                    {count > 0 && (
                      <span className="kc-ib-on">
                        <Led state="on" label={t`已在图上`} />
                        <Trans>图上 {count}</Trans>
                      </span>
                    )}
                  </b>
                )}
                <span className="kc-ib-meta">
                  {renaming && editing.error
                    ? editing.error
                    : check.ok
                      ? [
                          check.definition.overlay ? t`叠主图` : t`副图`,
                          t`${check.definition.outputs.length} 个输出`,
                          check.definition.inputs.length > 0 ? t`${check.definition.inputs.length} 个参数` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : t`定义不合规，加到图上后图例写原因`}
                </span>
              </span>
              <span className="kc-ib-side kc-ib-script-side">
                {renaming ? (
                  <>
                    <IconButton label={t`保存名字`} onClick={() => commit(saved)}>
                      <Check />
                    </IconButton>
                    <IconButton label={t`取消改名`} onClick={() => setEditing(null)}>
                      <X />
                    </IconButton>
                  </>
                ) : removing === saved.id ? (
                  <button type="button" className="kc-ib-confirm" onClick={() => onRemove(saved)}>
                    <Trans>确认删除</Trans>
                  </button>
                ) : (
                  <>
                    {index === active && (
                      <span className="kc-ib-add">
                        <Plus />
                        <Trans>添加</Trans>
                      </span>
                    )}
                    <IconButton
                      label={t`改名：${saved.name}`}
                      onClick={() => {
                        setRemoving(null)
                        setEditing({ id: saved.id, name: saved.name, error: null })
                      }}
                    >
                      <Pencil />
                    </IconButton>
                    <IconButton label={t`删除：${saved.name}`} onClick={() => setRemoving(saved.id)}>
                      <Trash2 />
                    </IconButton>
                  </>
                )}
              </span>
            </div>
          )
        })}
      </div>
    </>
  )
}
