// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { MAX_COMPARE } from '../../panels/kit/compare-link'
import type { ActionResult } from '../../panels/kit/types'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import { parseCompareInput } from './compare-input'

// 命令搜索「多股对比…」（#3005）：手输几只代码，一键排出每只一对日 K + 分时的一页。写法同「存为模板」（SaveTemplateDialog）：
// 一个框，框下写认出了几只、哪几项认不出、超了 10 只只取前 10 只；开不成写原因、不关窗。

export function CompareDialog({
  onCompare,
  onClose,
}: {
  onCompare: (symbols: readonly string[]) => ActionResult
  onClose: () => void
}) {
  const { t } = useLingui()
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const { symbols, bad } = parseCompareInput(text)
  const notes = [
    symbols.length > MAX_COMPARE ? t`认出 ${symbols.length} 只，只取前 ${MAX_COMPARE} 只` : '',
    bad.length > 0 ? t`认不出：${bad.join('、')}` : '',
  ].filter((note) => note !== '')
  const submit = () => {
    if (symbols.length < 2) return
    const result = onCompare(symbols)
    if (!result.ok) {
      setError(result.message)
      return
    }
    onClose()
  }
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`多股对比`}
      description={t`输入 2 到 ${MAX_COMPARE} 只的代码，新开一页：每只一对日 K 与分时，十字线、缩放时间与交易日跨品种同步。`}
      width={460}
      footer={
        <>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" disabled={symbols.length < 2} onClick={submit}>
            {symbols.length >= 2 ? t`排出 ${Math.min(symbols.length, MAX_COMPARE)} 只` : t`排出`}
          </Button>
        </>
      }
    >
      <form
        className="k-dlg-body"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <TextInput
          aria-label={t`代码`}
          autoFocus
          placeholder={t`例：600519 000001 300750`}
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setError('')
          }}
        />
        {notes.map((note) => (
          <p key={note} className="kc-goto-message" role="status">
            {note}
          </p>
        ))}
        <p className="kc-goto-message is-bad" role="alert">
          {error}
        </p>
      </form>
    </ConsoleDialog>
  )
}
