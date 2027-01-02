// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { pineFile, pineInfo, type SavedScript } from '../../analysis/script/library'
import { parseScript } from '../../analysis/script/definition'
import { Button } from '../../ui/Button'
import { downloadText } from './download'
import { usePanelHost, type PanelHost } from './host'
import type { ActionResult } from './types'

export function scriptKind(file: SavedScript): 'draft' | 'strategy' | 'indicator' {
  if (file.language) return pineInfo(file.script).kind
  const result = parseScript(file.script)
  return !result.ok ? 'draft' : result.definition.strategy ? 'strategy' : 'indicator'
}
export function scriptDescription(file: SavedScript) {
  const kind = scriptKind(file)
  const label = kind === 'draft' ? t`草稿` : kind === 'strategy' ? t`策略` : t`指标`
  if (!file.language) return `${label} · AssemblyScript`
  const { version } = pineInfo(file.script)
  return `${label} · Pine${version ? ` v${version}` : ''}`
}
export const exportScript = (file: SavedScript) =>
  downloadText(file.script, `${file.name}.${file.language ?? 'json'}`, 'text/plain;charset=utf-8')

export type NewScriptKind = 'indicator' | 'strategy'

export function newScriptTemplate(kind: NewScriptKind = 'indicator'): string {
  if (kind === 'indicator') return '//@version=6\nindicator("EMA", overlay=true)\nplot(ta.ema(close, 20))'
  return [
    '//@version=6',
    `strategy("${t`均线交叉策略`}", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=40)`,
    `fastLen = input.int(6, "${t`快线周期`}", minval=1)`,
    `slowLen = input.int(17, "${t`慢线周期`}", minval=2)`,
    'fast = ta.ema(close, fastLen)',
    'slow = ta.ema(close, slowLen)',
    `plot(fast, "${t`快线`}", color=color.aqua)`,
    `plot(slow, "${t`慢线`}", color=color.orange)`,
    'if ta.crossover(fast, slow)',
    `    strategy.entry("${t`做多`}", strategy.long)`,
    'if strategy.position_size > 0',
    `    strategy.exit("${t`止损`}", "${t`做多`}", stop=strategy.position_avg_price * 0.98)`,
    'if ta.crossunder(fast, slow)',
    `    strategy.close("${t`做多`}")`,
  ].join('\n')
}

export async function importFiles(host: PanelHost, files: File[]) {
  const errors: string[] = []
  let first: string | undefined
  for (const file of files) {
    if (!/\.pine$/i.test(file.name)) {
      errors.push(t`请选择 .pine 文件`)
      continue
    }
    try {
      const result = await host.scriptLibraryAction(pineFile(await file.text(), file.name))
      if (result.ok) first ??= result.id
      else errors.push(`${file.name} · ${result.message}`)
    } catch {
      errors.push(t`读不到文件 ${file.name}`)
    }
  }
  return { first, errors }
}

/** 把 .pine 文件拖进窗口就导入。指标窗开着时只有它里面的那一处接（inDialog）。 */
export function useScriptDrop(load: (files: File[]) => Promise<void>, inDialog?: () => boolean) {
  useEffect(() => {
    const receive = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return
      if (event.type === 'dragover') {
        event.preventDefault()
        return
      }
      const files = Array.from(event.dataTransfer.files)
      if (!files.some((file) => /\.pine$/i.test(file.name))) return
      event.preventDefault()
      if (document.querySelector('.kc-ib') && !inDialog?.()) return
      event.stopImmediatePropagation()
      void load(files)
    }
    window.addEventListener('dragover', receive, true)
    window.addEventListener('drop', receive, true)
    return () => {
      window.removeEventListener('dragover', receive, true)
      window.removeEventListener('drop', receive, true)
    }
  })
}

export function ScriptImports({
  open,
  onError,
  template = 'indicator',
}: {
  open: (id: string) => void
  onError: (message: string) => void
  template?: NewScriptKind
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const input = useRef<HTMLInputElement>(null)
  const create = async (source: string) => {
    const result = await host.scriptLibraryAction(pineFile(source, t`未命名`))
    if (!result.ok) onError(result.message)
    else if (result.id) open(result.id)
  }
  const load = async (files: File[]) => {
    const { first, errors } = await importFiles(host, files)
    if (errors.length) onError(errors.join(' · '))
    else if (first) open(first)
  }
  useScriptDrop(load, () => Boolean(input.current?.closest('.kc-ib')))
  return (
    <div className="kc-script-actions">
      <Button size="sm" onClick={() => create(newScriptTemplate(template))}>{t`新建`}</Button>
      <input
        hidden
        ref={input}
        type="file"
        multiple
        accept=".pine"
        onChange={(e) => {
          void load(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
      <Button size="sm" onClick={() => input.current?.click()}>{t`导入文件`}</Button>
      <Button size="sm" onClick={() => create('')}>{t`粘贴`}</Button>
    </div>
  )
}

export async function removeScript(host: Pick<PanelHost, 'scriptLibraryAction'>, id: string) {
  const result = await host.scriptLibraryAction({ type: 'remove', id })
  if (!result.ok) return result
  if (!result.removed) throw new Error('Missing deleted script')
  const removed = result.removed
  return {
    ok: true as const,
    saved: removed.saved,
    undo: () => host.scriptLibraryAction({ type: 'restore', ...removed }),
  }
}

export function useFileActions(onError: (message: string) => void) {
  const host = usePanelHost()
  const [removed, setRemoved] = useState<{ saved: SavedScript; undo: () => Promise<ActionResult> }[]>([])
  const [retry, setRetry] = useState<string | null>(null)
  const deleted = removed.find((x) => x.saved.id === retry) ?? removed.at(-1)
  async function remove(saved: SavedScript) {
    const result = await removeScript(host, saved.id)
    if (result.ok) setRemoved((current) => [...current, result])
    else onError(result.message)
    return result.ok
  }
  async function undo() {
    if (!deleted) return false
    const result = await deleted.undo()
    if (result.ok) {
      setRemoved((current) => current.filter((x) => x !== deleted))
      setRetry(null)
    } else {
      setRetry(deleted.saved.id)
      onError(result.message)
    }
    return result.ok
  }
  async function copy(file: SavedScript) {
    const result = await host.scriptLibraryAction({
      type: 'create',
      script: file.script,
      name: file.name,
      language: file.language,
    })
    if (!result.ok) onError(result.message)
    else return result.id
  }
  return { remove, copy, undo, deleted }
}
