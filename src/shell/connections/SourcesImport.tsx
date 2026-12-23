// SPDX-License-Identifier: AGPL-3.0-only
import { Tag } from '@katana-ui/react'
import { plural, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { customSourceStore } from '../../connections/sources/custom-source-state'
import {
  cardStatuses,
  importTally,
  incomingText,
  MAX_SOURCES,
  readSourcesFile,
  SOURCE_ID,
  type CardInput,
  type CardStatus,
  type ManifestSource,
  type SourcesManifest,
  type StrippedField,
} from '../../connections/sources/custom-source-transfer'
import {
  describeProblem,
  type CustomFailure,
  type CustomSourcesClient,
  type ImportPreview,
} from '../../connections/sources/custom-sources'
import { log } from '../../logging/log'
import { Button, buttonClass } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { revealInScroller } from './reveal'
import { TextInput } from '../../ui/TextInput'
import type { ConsoleController } from '../../workspace/store'
import { readFailureText, statusLabel, statusTone, strippedSummary } from './sources-transfer-texts'
import { addCustomConnection } from './use-custom-sources'

// 数据源批量导入（#3015，TSP X17）：拖入或选一个 .zip / .yaml → 每份一张预览卡（会登记哪些数据集、要不要 token、导出时去掉了什么、撞没撞），
// 逐份问本机服务的导入预览（#2377 的 import-preview，只校验不存）。撞名的就地改标识，改了马上重新问；坏的那份单独标原因、不能勾，不连累别的。
// 只新建：已有的配置、数据与 token 都不动（保存走 POST /data-sources，服务对已有 id 回 409）。完成后给结果汇总，写明哪几份要重新填 token。
// 交互照 TSP 的 ExtConfigTransfer.tsx（选文件 → 预览 → 改标识 → 导入；MIT，读取提交 2fcd397，2026-12-23），按我们的样子重写成多份。
// 逐份预览卡是通用件，本该在 KatanaUI；这一轮先放应用里，PR 里列在「应搬到 KatanaUI 的件」。

const ACCEPT = '.zip,.yaml,.yml,application/zip,text/yaml'
/**
 * 改标识时停手多久再问服务：打字的间隙不发请求；本地判得了的（不合规）不等。
 * 250ms 是待定的起步值，没有实测依据，测量票 #3018（评审 #3016）。已有的数：一次预览往返（服务 + 页面更新）
 * 2026-12-23 在 2 核开发机上 50 份逐份排队共 2.6–5.4 秒，折合每份约 52–108ms；按键间隔还没有可核对的出处或本机测量。
 */
const RECHECK_MS = 250

type Card = {
  key: string
  file: string
  /** 文件里的原文；读不了是 null。 */
  original: string | null
  unreadable: CardInput['unreadable']
  listed: ManifestSource | null
  changed: boolean
  /** 文件里带着凭据、读进来时去掉的（导出时去掉的在清单里）。 */
  strippedOnRead: StrippedField[]
  /** 配置里原来的标识（预览回来前是清单或原文里的）。 */
  originalId: string
  id: string
  preview: ImportPreview | null | undefined
  /** 预览失败的原因（逐条）。 */
  problems: string[]
  token: string
}

type Result = { key: string; id: string; name: string; ok: boolean; message: string | null; needsToken: boolean }

type Phase =
  | { step: 'pick'; error: string | null; reading: boolean }
  | { step: 'review'; file: string; manifest: SourcesManifest | null; busy: boolean }
  | { step: 'done'; results: Result[] }

const headId = (text: string | null) => (text === null ? null : (/^id:[ \t]*['"]?([^'"#\s]+)/m.exec(text)?.[1] ?? null))

function failureLines(failure: CustomFailure): string[] {
  if (failure.error === 'invalid_config') return failure.problems.map(describeProblem)
  // 服务的 import-preview 换不了标识时回 422 cannot_rename（流式写法的配置没有单独一行 id:），带的是英文的 message。
  if (/no top-level id line/.test(failure.message))
    return [t`配置里没有单独一行「id:」，改不了标识：先在编辑器里把 id 写成单独一行`]
  return [failure.message]
}

export function SourcesImport({
  client,
  controller,
  onClose,
}: {
  client: CustomSourcesClient
  controller: ConsoleController
  onClose: () => void
}) {
  const { t } = useLingui()
  const [phase, setPhase] = useState<Phase>({ step: 'pick', error: null, reading: false })
  const [cards, setCards] = useState<Card[]>([])
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [dragging, setDragging] = useState(false)
  // 这一节在连接列表下面：点开、读完文件、导完都把它滚进视野。
  const region = useRef<HTMLElement>(null)
  useEffect(() => {
    revealInScroller(region.current)
  }, [phase.step])
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    const pending = timers.current
    return () => {
      live.current = false
      for (const timer of pending.values()) clearTimeout(timer)
    }
  }, [])

  const patch = (key: string, change: Partial<Card> | ((card: Card) => Partial<Card>)) =>
    setCards((current) =>
      current.map((card) =>
        card.key === key ? { ...card, ...(typeof change === 'function' ? change(card) : change) } : card,
      ),
    )

  /** 每张卡此刻的标识（改名时先记这里）：服务的回答回来时标识已经又改了的，丢掉这次的回答。 */
  const ids = useRef(new Map<string, string>())
  /**
   * 第几次读文件（评审 #3016）：每读一个文件、每次「换个文件」都加一。迟到的预览回答、还没走完的逐份检查、改标识的定时器
   * 都带着发出时的批次，批次变了就作废。只比标识不够：新旧文件同名、同位置、同 id 时卡片的 key 和标识都一样，旧文件的原文会写进新卡片。
   * 卡片的 key 也带上批次，旧批次的回答连对得上的卡都找不到。
   */
  const batch = useRef(0)
  const current = (asked: number) => live.current && batch.current === asked
  /** 作废这一批：停掉改标识的定时器，下一批从空的标识表开始。 */
  const retire = () => {
    batch.current++
    for (const timer of timers.current.values()) clearTimeout(timer)
    timers.current.clear()
    ids.current = new Map()
  }

  /** 问服务这份按这个标识会怎样；id 是 null 时按配置里原来的标识问。 */
  const check = async (card: Pick<Card, 'key' | 'original'>, id: string | null, choose: boolean) => {
    if (card.original === null) return
    const round = batch.current
    const asked = ids.current.get(card.key)
    const reply = await client.importPreview(id === null ? { text: card.original } : { text: card.original, id })
    if (!current(round) || ids.current.get(card.key) !== asked) return
    if (reply.ok && id === null) ids.current.set(card.key, reply.value.id)
    patch(card.key, (item) =>
      reply.ok
        ? {
            preview: reply.value,
            problems: [],
            ...(id === null ? { id: reply.value.id, originalId: reply.value.id } : {}),
          }
        : { id: item.id, preview: null, problems: failureLines(reply) },
    )
    // 能新建的默认勾上（第一次预览）；改了标识变成能新建的也勾上（改名就是要导它）。包里重名的由合计再判。
    if (choose && reply.ok && reply.value.idState === 'free') setChosen((current) => new Set([...current, card.key]))
  }

  const read = async (file: File) => {
    retire()
    const round = batch.current
    setPhase({ step: 'pick', error: null, reading: true })
    const result = await readSourcesFile(file.name, new Uint8Array(await file.arrayBuffer()))
    if (!current(round)) return
    if (!result.ok) {
      setPhase({ step: 'pick', error: readFailureText(result.reason, result), reading: false })
      return
    }
    const next: Card[] = result.files.map((item, index) => {
      const incoming = item.status === 'ok' ? incomingText(item.text) : null
      const original = incoming?.text ?? null
      const id = item.listed?.id ?? headId(original) ?? item.file.replace(/\.ya?ml$/i, '')
      return {
        key: `${round}:${index}:${item.file}`,
        file: item.file,
        original,
        unreadable: item.status === 'ok' ? null : item.status,
        listed: item.listed,
        changed: item.status === 'ok' && item.changed,
        strippedOnRead: incoming?.stripped ?? [],
        originalId: id,
        id,
        preview: item.status === 'ok' ? undefined : null,
        problems: [],
        token: '',
      }
    })
    ids.current = new Map(next.map((card) => [card.key, card.id]))
    setCards(next)
    setChosen(new Set())
    setPhase({ step: 'review', file: file.name, manifest: result.manifest, busy: false })
    // 逐份排队问：本机服务一次只处理一份，50 份也不挤。
    for (const card of next) {
      if (!current(round)) return
      await check(card, null, true)
    }
  }

  const rename = (card: Card, id: string) => {
    const next = id.trim()
    ids.current.set(card.key, next)
    patch(card.key, { id: next })
    const timer = timers.current.get(card.key)
    if (timer) clearTimeout(timer)
    if (!SOURCE_ID.test(next)) {
      setChosen((current) => new Set([...current].filter((key) => key !== card.key)))
      return
    }
    timers.current.set(
      card.key,
      setTimeout(() => {
        timers.current.delete(card.key)
        void check(card, next, true)
      }, RECHECK_MS),
    )
  }

  const inputs: CardInput[] = cards.map((card) => ({
    key: card.key,
    unreadable: card.unreadable,
    id: card.id,
    preview: card.preview,
  }))
  const tally = importTally(inputs, chosen)
  const statuses = cardStatuses(inputs, chosen)
  const checking = cards.filter((card) => statuses.get(card.key) === 'checking').length

  const commit = async () => {
    if (phase.step !== 'review') return
    setPhase({ ...phase, busy: true })
    const results: Result[] = []
    for (const card of cards) {
      if (!chosen.has(card.key) || statuses.get(card.key) !== 'new' || !card.preview) continue
      const preview = card.preview
      const token = card.token.trim()
      const withToken = token !== '' && preview.auth !== 'none'
      const saved = await client.create(preview.text, withToken ? token : undefined)
      if (!saved.ok) {
        results.push({
          key: card.key,
          id: preview.id,
          name: preview.name,
          ok: false,
          message: saved.error === 'exists' ? t`刚刚有人建了同名的数据源，没有覆盖它` : failureLines(saved).join(t`；`),
          needsToken: false,
        })
        continue
      }
      let stored = false
      if (withToken) stored = (await client.saveToken(saved.value.id, token)).ok
      customSourceStore.upsert({ ...saved.value, tokenStored: saved.value.tokenStored || stored })
      // 不要 token 的、或这次填了 token 的连上；要 token 还没填的只加一行，不连（连了也只会报缺 token）。
      addCustomConnection(controller, saved.value.id, saved.value.name, saved.value.auth === 'none' || stored)
      results.push({
        key: card.key,
        id: saved.value.id,
        name: saved.value.name,
        ok: true,
        message: null,
        needsToken: saved.value.auth !== 'none' && !stored,
      })
    }
    if (!live.current) return
    const made = results.filter((item) => item.ok).length
    log.info('connections.data', `导入数据源配置 ${phase.file}：新建 ${made} 份，没导入 ${results.length - made} 份`)
    setPhase({ step: 'done', results })
  }

  const restart = () => {
    retire()
    setCards([])
    setChosen(new Set())
    setPhase({ step: 'pick', error: null, reading: false })
  }

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files[0]
    if (file && phase.step === 'pick') void read(file)
  }

  return (
    <section
      ref={region}
      className="kc-src-transfer"
      aria-label={t`导入数据源配置`}
      data-dragging={dragging || undefined}
      onDragOver={(event) => {
        if (phase.step !== 'pick') return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      {phase.step === 'pick' && (
        <>
          <div className="kc-src-drop">
            <span className="kc-src-drop-text">
              <b>{phase.reading ? t`正在读…` : t`把 .zip 或 .yaml 拖到这里`}</b>
              <small>{t`导入前逐份预览；只新建，不覆盖已有的配置与 token。ZIP 最多 ${MAX_SOURCES} 份、4 MiB`}</small>
            </span>
            <label className={buttonClass({ size: 'sm', className: 'kc-file-button' })}>
              {t`选择文件…`}
              <input
                type="file"
                accept={ACCEPT}
                aria-label={t`选择要导入的数据源配置`}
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
            <p className="kc-okx-note is-error" role="alert">
              {phase.error}
            </p>
          )}
          <div className="kc-src-actions">
            <Button size="sm" onClick={onClose}>
              {t`收起`}
            </Button>
          </div>
        </>
      )}

      {phase.step === 'review' && (
        <>
          <p className="kc-src-file">
            <b title={phase.file}>{phase.file}</b>
            <small>
              {phase.manifest?.createdAt
                ? t`导出于 ${new Date(phase.manifest.createdAt).toLocaleString()} · ${plural(cards.length, { other: '# 份' })}`
                : t`${plural(cards.length, { other: '# 份' })}（没有清单，按包里的 .yaml 读）`}
            </small>
          </p>
          <ul className="kc-src-cards" aria-label={t`要导入的数据源`}>
            {cards.map((card) => (
              <ImportCard
                key={card.key}
                card={card}
                status={statuses.get(card.key)}
                chosen={chosen.has(card.key)}
                busy={phase.busy}
                onChoose={(on) =>
                  setChosen((current) => {
                    const next = new Set(current)
                    if (on) next.add(card.key)
                    else next.delete(card.key)
                    return next
                  })
                }
                onRename={(id) => rename(card, id)}
                onToken={(token) => patch(card.key, { token })}
              />
            ))}
          </ul>
          <footer className="kc-src-footer">
            <span className="kc-src-tally" role="status">
              {checking > 0
                ? t`正在逐份检查（还剩 ${checking} 份）…`
                : tally.ready === 0 && tally.broken === cards.length
                  ? t`没有可以导入的：每份的原因写在卡上`
                  : [
                      t`已勾 ${tally.ready} 份`,
                      ...(tally.clashing > 0 ? [t`${tally.clashing} 份撞名待改`] : []),
                      ...(tally.broken > 0 ? [t`${tally.broken} 份不能导入`] : []),
                    ].join(' · ')}
            </span>
            <div className="kc-src-actions">
              <Button size="sm" disabled={phase.busy} onClick={restart}>
                {t`换个文件`}
              </Button>
              <Button
                size="sm"
                variant="primary"
                pending={phase.busy}
                disabled={phase.busy || tally.ready === 0}
                onClick={() => void commit()}
              >
                {t`导入 ${tally.ready} 份`}
              </Button>
            </div>
          </footer>
        </>
      )}

      {phase.step === 'done' && <ImportResults results={phase.results} onAgain={restart} onClose={onClose} />}
    </section>
  )
}

function ImportCard({
  card,
  status,
  chosen,
  busy,
  onChoose,
  onRename,
  onToken,
}: {
  card: Card
  status: CardStatus | undefined
  chosen: boolean
  busy: boolean
  onChoose: (on: boolean) => void
  onRename: (id: string) => void
  onToken: (token: string) => void
}) {
  const { t } = useLingui()
  // 要 token 的卡默认只给一个「现在填 token」：50 份都摊开输入框太长，导入后在连接里填也一样。
  const [tokenOpen, setTokenOpen] = useState(card.token !== '')
  const preview = card.preview
  // 预览不出来（读不了、配置有问题）时没有可信的名字与标识：标题用文件名，标识只写清单里记的。
  const name = preview?.name ?? card.listed?.name ?? card.file
  const shownId = preview ? card.id : (card.listed?.id ?? null)
  const renameable =
    card.original !== null &&
    (status === 'exists' ||
      status === 'reserved' ||
      status === 'duplicate' ||
      status === 'badId' ||
      card.id !== card.originalId)
  const stripped = card.listed?.stripped ?? []
  const suggested = preview?.suggestedId ?? null
  const reason = (() => {
    switch (status) {
      case 'exists':
        return t`已有 id 为 ${card.id} 的数据源，不会覆盖它；换个标识就能另存为新的一份`
      case 'reserved':
        return t`${card.id} 是内置数据源的 id，不能用：改个标识`
      case 'duplicate':
        return t`包里另一份也叫 ${card.id}：改个标识，或只勾其中一份`
      case 'badId':
        return t`标识要小写字母开头，只用小写字母、数字、短横线，2 到 32 位`
      case 'unreadable':
        return card.unreadable === 'tooLarge'
          ? t`这份太大（超过 1 MiB），没有读`
          : card.unreadable === 'missing'
            ? t`清单里有这份，包里却没有这个文件`
            : t`这份不是文本（UTF-8），读不了`
      default:
        return null
    }
  })()
  const auth = preview?.auth ?? card.listed?.auth ?? null
  const inputId = `src-import-id-${card.key.replace(/[^a-z0-9]/gi, '-')}`
  const tokenId = `${inputId}-token`
  return (
    <li className="kc-src-card" data-status={status} data-checked={chosen || undefined}>
      <div className="kc-src-card-head">
        <Checkbox
          checked={chosen && status === 'new'}
          disabled={busy || status !== 'new'}
          label={t`导入 ${name}`}
          onChange={onChoose}
        />
        <span className="kc-src-card-title">
          <b>{name}</b>
          {shownId && <code>{shownId}</code>}
        </span>
        <Tag tone={statusTone(status)} size="sm">
          {status === 'new' && card.id !== card.originalId ? t`改名后新建` : statusLabel(status)}
        </Tag>
      </div>
      <div className="kc-src-card-body">
        {preview && (
          <p className="kc-src-line">
            {[
              ...(preview.datasets.length > 0 ? [t`数据集 ${preview.datasets.join('、')}`] : []),
              ...(preview.schemas.length > 0
                ? [
                    t`记录型 ${preview.schemas
                      .map((item) => `${item.schema}（${item.source === 'file' ? t`本地文件` : 'HTTP'}）`)
                      .join('、')}`,
                  ]
                : []),
              auth === 'none' ? t`不要 token` : t`要 token（文件里不带）`,
            ].join(' · ')}
          </p>
        )}
        {stripped.length > 0 && <p className="kc-src-line">{t`导出时去掉了：${strippedSummary(stripped)}`}</p>}
        {card.strippedOnRead.length > 0 && (
          <p className="kc-src-line is-warn">{t`文件里带着凭据，导入时去掉了：${strippedSummary(card.strippedOnRead)}`}</p>
        )}
        {card.changed && <p className="kc-src-line">{t`这份跟导出时不一样（包里的文件后来改过），按现在的内容预览`}</p>}
        {reason && <p className={status === 'unreadable' ? 'kc-src-line is-bad' : 'kc-src-line is-warn'}>{reason}</p>}
        {status === 'invalid' && card.problems.length > 0 && (
          <ul className="kc-src-problems" aria-label={t`${name} 的问题`}>
            {card.problems.map((problem, index) => (
              <li key={index}>{problem}</li>
            ))}
          </ul>
        )}
        {renameable && (
          <div className="kc-src-rename">
            <label htmlFor={inputId}>{t`新标识`}</label>
            <TextInput
              id={inputId}
              size="sm"
              spellCheck={false}
              autoComplete="off"
              value={card.id}
              disabled={busy}
              onChange={(event) => onRename(event.target.value)}
            />
            {suggested !== null && suggested !== card.id && status !== 'new' && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => onRename(suggested)}>
                {t`用 ${suggested}`}
              </Button>
            )}
          </div>
        )}
        {preview && auth !== 'none' && status === 'new' && !tokenOpen && (
          <div>
            <Button size="sm" variant="link" disabled={busy} onClick={() => setTokenOpen(true)}>
              {t`现在填 token`}
            </Button>
          </div>
        )}
        {preview && auth !== 'none' && status === 'new' && tokenOpen && (
          <div className="kc-src-rename">
            <label htmlFor={tokenId}>{t`Token（可选）`}</label>
            <TextInput
              id={tokenId}
              type="password"
              size="sm"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              value={card.token}
              disabled={busy}
              placeholder={t`不填也行，导入后再填`}
              onChange={(event) => onToken(event.target.value)}
            />
          </div>
        )}
      </div>
    </li>
  )
}

function ImportResults({ results, onAgain, onClose }: { results: Result[]; onAgain: () => void; onClose: () => void }) {
  const { t } = useLingui()
  const made = results.filter((item) => item.ok)
  const failed = results.filter((item) => !item.ok)
  const needToken = made.filter((item) => item.needsToken)
  return (
    <div className="kc-src-result">
      <p className={failed.length > 0 ? 'kc-okx-note is-warn' : 'kc-okx-note is-ok'} role="status">
        {failed.length > 0
          ? t`新建了 ${plural(made.length, { other: '# 份' })}，${plural(failed.length, { other: '# 份' })}没导入。已有的数据源、配置与 token 都没动`
          : t`新建了 ${plural(made.length, { other: '# 份' })}。已有的数据源、配置与 token 都没动`}
      </p>
      {made.length > 0 && (
        <ul className="kc-src-facts" aria-label={t`新建的`}>
          {made.map((item) => (
            <li key={item.key}>
              <b>{item.name}</b> <code>{item.id}</code>
              {item.needsToken && <small className="is-warn">{` · ${t`要填 token`}`}</small>}
            </li>
          ))}
        </ul>
      )}
      {needToken.length > 0 && (
        <p className="kc-src-line is-warn">
          {t`配置文件不带 token：${needToken.map((item) => item.name).join('、')} 要重新填。在上面的连接列表里点这一行的「设置」，填进 Token 框保存。`}
        </p>
      )}
      {failed.length > 0 && (
        <ul className="kc-src-problems" aria-label={t`没导入的`}>
          {failed.map((item) => (
            <li key={item.key}>
              <b>{item.name}</b>
              {t`：${item.message ?? ''}`}
            </li>
          ))}
        </ul>
      )}
      <div className="kc-src-actions">
        <Button size="sm" onClick={onAgain}>
          {t`再导一个`}
        </Button>
        <Button size="sm" variant="primary" onClick={onClose}>
          {t`完成`}
        </Button>
      </div>
    </div>
  )
}
