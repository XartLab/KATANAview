// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { plural } from '@lingui/core/macro'
import { useState, type DragEvent } from 'react'
import { log } from '../../logging/log'
import { Button, buttonClass } from '../../ui/Button'
import { SECRET_CATEGORIES, type CategoryId } from '../../workspace/backup/backup-format'
import type { ImportBatch } from '../../workspace/backup/import-batches'
import { changeSummary, type Choice } from '../../workspace/backup/import-plan'
import {
  commitImport,
  previewImport,
  revertBatch,
  type Context,
  type ImportPreview,
} from '../../workspace/backup/import-session'
import { identifyFailureText } from './backup-texts'
import { ImportPreviewCard } from './ImportPreviewCard'

// 导入（#2925，TSP Y08）：一个入口收我们导出过的文件（备份包、工作区 JSON、数据源 .yaml、台账备份）→ 认出来、出预览（只读）
// → 勾类别、同名逐条定 → 确认写入 → 结果与「撤回这一批」。流程照 TSP 的 ImportCenter.tsx（选择文件 · 预览确认 · 处理结果；MIT，读取提交 ef7a9c9）。
// 备份口令只在这一页的内存里，导入完就丢。

type Phase =
  | { step: 'pick'; error: string | null; reading: boolean }
  | {
      step: 'preview'
      bytes: Uint8Array
      preview: ImportPreview
      choices: Record<string, Choice>
      excluded: ReadonlySet<CategoryId>
      passphrase: string | null
      busy: boolean
    }
  | { step: 'done'; batch: ImportBatch; saved: boolean; skipped: number; reverting: boolean }

const ACCEPT = '.zip,.json,.yaml,.yml,application/zip,application/json,text/yaml'
const START: Phase = { step: 'pick', error: null, reading: false }

export function ImportCenter({ context, onImported }: { context: Context; onImported: () => void }) {
  const { t } = useLingui()
  const [phase, setPhase] = useState<Phase>(START)
  const [dragging, setDragging] = useState(false)

  const read = async (file: File) => {
    setPhase({ step: 'pick', error: null, reading: true })
    const bytes = new Uint8Array(await file.arrayBuffer())
    const shown = await previewImport(context, file.name, bytes)
    if (!shown.ok) {
      setPhase({ step: 'pick', error: identifyFailureText(shown.reason, shown.version), reading: false })
      return
    }
    setPhase({
      step: 'preview',
      bytes,
      preview: shown.preview,
      choices: {},
      excluded: new Set(SECRET_CATEGORIES),
      passphrase: null,
      busy: false,
    })
  }
  const unlock = async (passphrase: string) => {
    if (phase.step !== 'preview') return
    setPhase({ ...phase, busy: true })
    const shown = await previewImport(context, phase.preview.file, phase.bytes, passphrase)
    if (shown.ok) setPhase({ ...phase, preview: shown.preview, passphrase, busy: false })
    else setPhase({ ...phase, busy: false })
  }
  const confirm = async () => {
    if (phase.step !== 'preview') return
    setPhase({ ...phase, busy: true })
    const { skipped } = changeSummary(phase.preview.categories, phase.choices, phase.excluded)
    const { batch, saved } = await commitImport(context, phase.preview, phase.choices, Date.now(), {
      excluded: phase.excluded,
      passphrase: phase.passphrase,
    })
    log.info('workspace', `导入 ${batch.file}：写入 ${batch.entries.length} 项，没写进 ${batch.failed.length} 项`)
    setPhase({ step: 'done', batch, saved, skipped, reverting: false })
    onImported()
  }
  const revert = async () => {
    if (phase.step !== 'done') return
    setPhase({ ...phase, reverting: true })
    const reverted = await revertBatch(context, phase.batch.id)
    if (reverted) log.info('workspace', `撤回导入 ${reverted.file}：没撤成 ${reverted.revertFailed.length} 项`)
    setPhase({ ...phase, batch: reverted ?? phase.batch, reverting: false })
    onImported()
  }
  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files[0]
    if (file && phase.step !== 'preview') void read(file)
  }

  return (
    <section
      className="kc-bk-section"
      aria-labelledby="kc-bk-import"
      data-dragging={dragging || undefined}
      onDragOver={(event) => {
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <h4 id="kc-bk-import">{t`导入`}</h4>

      {phase.step === 'pick' && (
        <>
          <div className="kc-bk-card">
            <div className="kc-bk-row">
              <span className="kc-bk-row-label">
                {phase.reading ? t`正在读…` : t`备份包、工作区、数据源配置或台账备份`}
                <small>{t`也可以把文件拖到这里；导入前会先列出本次变更`}</small>
              </span>
              <label className={buttonClass({ size: 'sm', className: 'kc-file-button' })}>
                {t`选择文件…`}
                <input
                  type="file"
                  accept={ACCEPT}
                  aria-label={t`选择要导入的文件`}
                  disabled={phase.reading}
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (file) void read(file)
                  }}
                />
              </label>
            </div>
          </div>
          {phase.error && (
            <p className="kc-bk-note is-bad" role="alert">
              {phase.error}
            </p>
          )}
        </>
      )}

      {phase.step === 'preview' && (
        <ImportPreviewCard
          preview={phase.preview}
          choices={phase.choices}
          onChoices={(choices) => setPhase({ ...phase, choices })}
          excluded={phase.excluded}
          onExcluded={(excluded) => setPhase({ ...phase, excluded })}
          busy={phase.busy}
          onUnlock={(passphrase) => void unlock(passphrase)}
          onConfirm={() => void confirm()}
          onCancel={() => setPhase(START)}
        />
      )}

      {phase.step === 'done' && (
        <div className="kc-bk-result">
          <p className="kc-bk-summary" role="status">
            {phase.batch.revertedAt !== null
              ? t`已撤回这一批`
              : t`已导入 ${phase.batch.entries.length} 项，跳过 ${phase.skipped} 项，失败 ${phase.batch.failed.length} 项`}
          </p>
          {!phase.saved && (
            <p className="kc-bk-note is-bad" role="alert">
              {t`导入记录没存下（本机存储满了），这一批不能撤回`}
            </p>
          )}
          {phase.batch.failed.length > 0 && (
            <ul className="kc-bk-failed" aria-label={t`没写进去的`}>
              {phase.batch.failed.map((item, index) => (
                <li key={`${item.label}-${index}`}>
                  <span title={item.label}>{item.label}</span>
                  <small>{item.message}</small>
                </li>
              ))}
            </ul>
          )}
          <div className="kc-bk-actions">
            {phase.saved && phase.batch.revertedAt === null && phase.batch.entries.length > 0 && (
              <Button size="sm" pending={phase.reverting} disabled={phase.reverting} onClick={() => void revert()}>
                {t`撤回这一批`}
              </Button>
            )}
            <Button size="sm" onClick={() => setPhase(START)}>
              {t`再导一个`}
            </Button>
          </div>
          {phase.batch.revertFailed.length > 0 && (
            <p className="kc-bk-note is-bad" role="alert">
              {t`没撤成 ${plural(phase.batch.revertFailed.length, { other: '# 项' })}：${phase.batch.revertFailed
                .map((item) => item.label)
                .join('、')}`}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
