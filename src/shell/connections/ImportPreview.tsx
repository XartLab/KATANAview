// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { ImportPreview as Preview } from '../../connections/sources/custom-sources'
import { Button } from '../../ui/Button'
import { TextInput } from '../../ui/TextInput'

// 导入配置前的预览（#2377，TSP 的「单表配置分享」X17）：选了文件先看这份配置会登记什么、标识撞不撞，再决定载入。
// 载入只是把（可能换过标识的）原文放进编辑器的文本框；存仍然走「保存」，不覆盖已有的配置，也不带 token。

export function ImportPreview({
  preview,
  busy,
  onRename,
  onLoad,
  onDismiss,
}: {
  preview: Preview
  busy: boolean
  /** 按这个标识重新预览。 */
  onRename: (id: string) => void
  onLoad: () => void
  onDismiss: () => void
}) {
  const { t } = useLingui()
  const [renamed, setRenamed] = useState(preview.suggestedId ?? '')
  const taken = preview.idState !== 'free'
  const state =
    preview.idState === 'exists'
      ? t`已经有 id 为 ${preview.id} 的数据源，载入后保存会提示重名，不会覆盖它`
      : preview.idState === 'reserved'
        ? t`${preview.id} 是内置数据源的 id，不能用`
        : t`${preview.id} 还没被用`
  const auth = preview.auth === 'none' ? t`不要 token` : t`要 token（配置里不带，载入后在下面的 Token 框里填）`
  return (
    <section className="kc-custom-import" aria-label={t`导入预览`}>
      <b>{t`导入预览：${preview.name}`}</b>
      <p className={taken ? 'kc-okx-note is-error' : 'kc-okx-note is-ok'} role="status">
        {state}
      </p>
      <ul>
        {preview.datasets.map((id) => (
          <li key={`d-${id}`}>{t`表格数据集 ${id}`}</li>
        ))}
        {preview.tables.map((table) => (
          <li key={`t-${table.key}`}>{t`自定义扩展表 ${table.id}（${table.name}）`}</li>
        ))}
        {preview.schemas.map((item) => (
          <li key={`s-${item.schema}`}>
            {item.source === 'file' ? t`记录型 ${item.schema}（本地文件）` : t`记录型 ${item.schema}（HTTP）`}
            {item.poll !== null && ` · ${t`每 ${item.poll} 秒轮询`}`}
          </li>
        ))}
        <li>{auth}</li>
      </ul>
      {taken && (
        <div className="kc-custom-actions">
          <label htmlFor="custom-import-rename">{t`换个标识`}</label>
          <TextInput
            id="custom-import-rename"
            size="sm"
            spellCheck={false}
            value={renamed}
            disabled={busy}
            onChange={(event) => setRenamed(event.target.value)}
          />
          <Button size="sm" disabled={busy || renamed.trim() === ''} onClick={() => onRename(renamed.trim())}>
            {t`按这个标识预览`}
          </Button>
        </div>
      )}
      <div className="kc-custom-actions">
        <Button variant="primary" size="sm" disabled={busy || preview.idState === 'reserved'} onClick={onLoad}>
          {t`载入到配置框`}
        </Button>
        <Button size="sm" disabled={busy} onClick={onDismiss}>
          {t`不载入`}
        </Button>
      </div>
    </section>
  )
}
