// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { plural } from '@lingui/core/macro'
import { Check, CircleAlert, Upload } from 'lucide-react'
import { useState, type DragEvent } from 'react'
import { log } from '../logging/log'
import { Button, buttonClass } from '../ui/Button'
import type { ImportBatch } from '../workspace/backup/import-batches'
import type { Choice } from '../workspace/backup/import-plan'
import { commitImport, previewImport, type Context, type ImportPreview } from '../workspace/backup/import-session'
import { identifyFailureText } from './backup-texts'
import { ImportPreviewCard } from './ImportPreviewCard'

// 导入中心（#2777，TSP Y08）：一个入口（拖进来或选文件）收我们导出过的任何文件 → 认出来、出预览（只读）→ 冲突逐条定 → 确认写入 → 结果。
// 三步的进度条照 TSP 的 ImportCenter.tsx（选择文件 · 预览确认 · 处理结果；MIT，读取提交 ef7a9c9，2026-12-07），只取流程。

type Phase =
  | { step: 'pick'; error: string | null; reading: boolean }
  | { step: 'preview'; preview: ImportPreview; choices: Record<string, Choice>; busy: boolean }
  | { step: 'done'; batch: ImportBatch; saved: boolean }

const ACCEPT = '.zip,.json,.yaml,.yml,application/zip,application/json,text/yaml'

export function ImportCenter({ context, onImported }: { context: Context; onImported: () => void }) {
  const { t } = useLingui()
  const [phase, setPhase] = useState<Phase>({ step: 'pick', error: null, reading: false })
  const [dragging, setDragging] = useState(false)

  const read = async (file: File) => {
    setPhase({ step: 'pick', error: null, reading: true })
    const shown = await previewImport(context, file.name, new Uint8Array(await file.arrayBuffer()))
    if (!shown.ok) {
      setPhase({ step: 'pick', error: identifyFailureText(shown.reason, shown.version), reading: false })
      return
    }
    setPhase({ step: 'preview', preview: shown.preview, choices: {}, busy: false })
  }
  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files[0]
    if (file) void read(file)
  }
  const confirm = async () => {
    if (phase.step !== 'preview') return
    setPhase({ ...phase, busy: true })
    const { batch, saved } = await commitImport(context, phase.preview, phase.choices, Date.now())
    log.info('workspace', `导入 ${batch.file}：写入 ${batch.entries.length} 条，没写进 ${batch.failed.length} 条`)
    setPhase({ step: 'done', batch, saved })
    onImported()
  }

  const stepIndex = phase.step === 'pick' ? 0 : phase.step === 'preview' ? 1 : 2
  const steps = [t`选择文件`, t`预览确认`, t`处理结果`]
  return (
    <section className="kc-bk-section" aria-labelledby="kc-bk-import">
      <header className="kc-bk-head">
        <h4 id="kc-bk-import">{t`导入`}</h4>
        <ol className="kc-bk-steps" aria-label={t`导入进度`}>
          {steps.map((label, index) => (
            <li
              key={label}
              aria-current={index === stepIndex ? 'step' : undefined}
              data-done={index < stepIndex || undefined}
            >
              <span className="kc-bk-step-dot">{index < stepIndex ? <Check aria-hidden size={10} /> : index + 1}</span>
              {label}
            </li>
          ))}
        </ol>
      </header>

      {phase.step === 'pick' && (
        <>
          <div
            className="kc-bk-drop"
            data-dragging={dragging || undefined}
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
          >
            <Upload aria-hidden size={20} />
            <span className="kc-bk-drop-title">{phase.reading ? t`正在读…` : t`把导出过的文件拖到这里`}</span>
            <span className="kc-bk-drop-hint">
              {t`整包备份 .zip · 工作区 .json · 数据源 .yaml · 台账 .json；先出预览，不会直接写`}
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
          {phase.error && (
            <p className="kc-bk-error" role="alert">
              <CircleAlert aria-hidden size={14} />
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
          busy={phase.busy}
          onConfirm={() => void confirm()}
          onCancel={() => setPhase({ step: 'pick', error: null, reading: false })}
        />
      )}

      {phase.step === 'done' && (
        <div className="kc-bk-result" role="status">
          <p className={phase.batch.entries.length > 0 ? 'kc-bk-note is-ok' : 'kc-bk-note'}>
            <Check aria-hidden size={14} />
            {t`已从 ${phase.batch.file} 导入 ${plural(phase.batch.entries.length, { other: '# 条' })}`}
            {phase.saved ? ` · ${t`可以在下面的导入记录里整批撤回`}` : ''}
          </p>
          {!phase.saved && (
            <p className="kc-bk-error" role="alert">
              <CircleAlert aria-hidden size={14} />
              {t`导入记录没存下（本机存储满了或不可用），这一批不能从这里撤回`}
            </p>
          )}
          {phase.batch.failed.length > 0 && (
            <ul className="kc-bk-failed" aria-label={t`没写进去的`}>
              {phase.batch.failed.map((item, index) => (
                <li key={`${item.label}-${index}`}>
                  <b title={item.label}>{item.label}</b>
                  <span>{item.message}</span>
                </li>
              ))}
            </ul>
          )}

          <Button size="sm" onClick={() => setPhase({ step: 'pick', error: null, reading: false })}>
            {t`再导一个`}
          </Button>
        </div>
      )}
    </section>
  )
}
