// SPDX-License-Identifier: AGPL-3.0-only
import { Tag } from '@katana-ui/react'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  buildSourcesZip,
  exportPlan,
  MAX_SOURCES,
  sourcesZipName,
} from '../../connections/sources/custom-source-transfer'
import type { CustomSourceSummary } from '../../connections/sources/custom-sources'
import { log } from '../../logging/log'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { revealInScroller } from './reveal'
import { APP_VERSION } from '../app-info'
import { strippedSummary } from './sources-transfer-texts'

// 数据源批量导出（#3015，TSP X17）：勾几份 → 一个 ZIP（每份一个 .yaml 加清单），token 与凭据样的参数一律去掉。
// 跟 TSP 一次导一份不同：这里先列出每份会去掉哪几项，底部合计，导出前就看得到；读不懂的那份不能勾，说清原因。
// 勾选列表是通用件，本该在 KatanaUI；这一轮先放应用里，PR 里列在「应搬到 KatanaUI 的件」。

function download(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** 本机日期 YYYY-MM-DD（文件名用）。 */
const localDate = (now: number) => {
  const date = new Date(now)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function SourcesExport({
  sources,
  onClose,
}: {
  sources: readonly CustomSourceSummary[]
  onClose: (message: string | null) => void
}) {
  const { t } = useLingui()
  const plan = useMemo(() => exportPlan(sources), [sources])
  const exportable = sources.filter((source) => plan.get(source.id)?.ok)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set(exportable.slice(0, MAX_SOURCES).map((source) => source.id)),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // 这一节在连接列表下面：点开就把列表滚进视野，不然要自己往下找。
  const region = useRef<HTMLElement>(null)
  useEffect(() => {
    revealInScroller(region.current)
  }, [])

  const picked = exportable.filter((source) => chosen.has(source.id))
  const strippedCount = picked.reduce((sum, source) => {
    const portable = plan.get(source.id)
    return sum + (portable?.ok ? portable.stripped.length : 0)
  }, 0)
  const allOn = exportable.length > 0 && picked.length === exportable.length
  const over = picked.length > MAX_SOURCES

  const toggle = (id: string, on: boolean) =>
    setChosen((current) => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  const run = async () => {
    setBusy(true)
    setError(null)
    const now = Date.now()
    const made = await buildSourcesZip({ createdAt: now, appVersion: APP_VERSION, sources: picked })
    setBusy(false)
    if (!made.ok) {
      setError(
        made.error === 'tooMany'
          ? t`一次最多导出 ${MAX_SOURCES} 份`
          : made.error === 'yaml'
            ? t`这几份的 YAML 读不懂，先在编辑器里改好：${(made.ids ?? []).join('、')}`
            : t`先勾要导出的数据源`,
      )
      return
    }
    const name = sourcesZipName(localDate(now))
    download(name, made.zip)
    log.info('connections.data', `导出数据源配置：${name}，${picked.length} 份，去掉 ${strippedCount} 项凭据`)
    onClose(
      strippedCount > 0
        ? t`已导出 ${name}：${plural(picked.length, { other: '# 份' })}，去掉了 ${plural(strippedCount, { other: '# 项凭据' })}`
        : t`已导出 ${name}：${plural(picked.length, { other: '# 份' })}，没有要去掉的凭据`,
    )
  }

  return (
    <section ref={region} className="kc-src-transfer" aria-label={t`导出数据源配置`}>
      <div className="kc-src-toolbar">
        <Checkbox
          checked={allOn}
          disabled={busy || exportable.length === 0}
          onChange={(on) => setChosen(new Set(on ? exportable.map((source) => source.id) : []))}
        >
          {t`全选`}
        </Checkbox>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy || exportable.length === 0}
          onClick={() =>
            setChosen(new Set(exportable.filter((source) => !chosen.has(source.id)).map((source) => source.id)))
          }
        >
          {t`反选`}
        </Button>
        <span className="kc-src-count">{t`共 ${plural(sources.length, { other: '# 份' })}`}</span>
      </div>
      <ul className="kc-src-list" aria-label={t`要导出的数据源`}>
        {sources.map((source) => {
          const portable = plan.get(source.id)
          const readable = portable?.ok === true
          const stripped = portable?.ok ? portable.stripped : []
          const kinds = [...source.datasets, ...(source.schemas ?? []).map((item) => item.schema)]
          return (
            <li key={source.id} className="kc-src-item" data-checked={chosen.has(source.id) || undefined}>
              <Checkbox
                checked={readable && chosen.has(source.id)}
                disabled={busy || !readable}
                label={source.name}
                onChange={(on) => toggle(source.id, on)}
              />
              <div className="kc-src-item-body">
                <div className="kc-src-item-head">
                  <b>{source.name}</b>
                  <code>{source.id}</code>
                  {stripped.length > 0 && (
                    <Tag tone="warn" size="sm">
                      {t`去掉 ${stripped.length} 项`}
                    </Tag>
                  )}
                </div>
                {kinds.length > 0 && <small className="kc-src-kinds">{t`数据集：${kinds.join('、')}`}</small>}
                {!readable ? (
                  <small className="kc-src-line is-bad">{t`YAML 读不懂，不能导出：先在编辑器里改好`}</small>
                ) : stripped.length > 0 ? (
                  <small className="kc-src-line is-warn">
                    {t`会去掉：${strippedSummary(stripped)}`}
                    {portable?.ok &&
                      portable.authParam !== null &&
                      ` ${t`（导入后要填 token，经 URL 参数 ${portable.authParam} 带上）`}`}
                  </small>
                ) : (
                  <small className="kc-src-line">
                    {source.auth === 'none' ? t`没有凭据，原样导出` : t`token 在本机保险箱里，不进文件`}
                  </small>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      <footer className="kc-src-footer">
        <span className="kc-src-tally" role="status">
          {strippedCount > 0
            ? t`已选 ${picked.length} 份 · 将去掉 ${strippedCount} 项凭据`
            : t`已选 ${picked.length} 份 · 没有要去掉的凭据`}
          {over && <span className="is-bad">{t`（一次最多 ${MAX_SOURCES} 份）`}</span>}
        </span>
        <div className="kc-src-actions">
          <Button size="sm" disabled={busy} onClick={() => onClose(null)}>
            {t`取消`}
          </Button>
          <Button
            size="sm"
            variant="primary"
            pending={busy}
            disabled={busy || picked.length === 0 || over}
            onClick={() => void run()}
          >
            {t`导出 ZIP`}
          </Button>
        </div>
      </footer>
      {error && (
        <p className="kc-okx-note is-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
