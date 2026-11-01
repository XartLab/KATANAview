// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useRef, useState } from 'react'
import {
  CSV_PROFILES,
  decodeCsvBytes,
  parseCsv,
  previewCsv,
  type CsvPreview,
  type CsvProfile,
  type ParsedImport,
} from '../../ledger/csv'
import { ledgerOutcome } from '../../ledger/outcome'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { FormMessage } from './FormMessage'
import { FormRow } from './FormRow'
import { formatMoneyList, readAccounts } from './ledger-view'
import { useLedgerRead } from './use-ledger'

// 导入 CSV：选文件 → 预览前几行和要用的列映射 → 选账户 → 看新增 / 重复 / 冲突各几笔 → 导入。
// 解析在动作外（ledger/csv.ts，papaparse 点到这里才加载），写入只经 host.ledgerAction 的 import.commit：整批要么全进要么全不进，
// 同一份文件再导入以去重键认出重复（决策记录 0014）。字段与对话框顺序参照 ATAS X 8.0.15 Journal › Executions 的导入（#232 没有实测它的
// 导入窗，这里按 #237 的决定做：文件选择、导入前预览、列映射）。

const NEW_ACCOUNT = '__new'
const AUTO = 'auto'
const SAMPLE_ROWS = 5

type Analysis =
  | { ok: true; preview: CsvPreview; parsed: ParsedImport; profile: CsvProfile | null }
  | { ok: false; message: string }

type Source = { name: string; bytes: ArrayBuffer; encoding: 'utf-8' | 'gbk'; profile: string; zone: string | null }

async function analyze(source: Source): Promise<Analysis> {
  const text = decodeCsvBytes(source.bytes, source.encoding)
  if (typeof text !== 'string') return { ok: false, message: text.error }
  const chosen = source.profile === AUTO ? undefined : (source.profile as CsvProfile)
  const preview = await previewCsv(text, chosen, SAMPLE_ROWS)
  if (preview.profile === null)
    return {
      ok: false,
      message: t`认不出这份文件的格式（支持：KATANA 台账导出的 CSV、币安 U 本位永续成交）。可以在上面手动选格式。`,
    }
  const parsed = await parseCsv(text, {
    fileName: source.name,
    profile: preview.profile,
    timeZone: source.zone ?? undefined,
  })
  return { ok: true, preview, parsed, profile: preview.profile }
}

export function ImportDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`导入 CSV`}
      description={t({
        message: '从 CSV 文件导入成交：选文件、核对列映射、看新增和重复各几笔，再导入。',
        context: 'tooltip',
      })}
      width={680}
      className="kc-lt-dialog"
    >
      <ImportForm ctx={ctx} onClose={onClose} />
    </ConsoleDialog>
  )
}

function ImportForm({ onClose }: { ctx: PanelContext; onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const version = useSelector(host.ledger.store, (state) => state.version)
  const accounts = useLedgerRead(readAccounts).filter(
    (account) => account.source === 'import' && account.archivedAt === null,
  )
  const input = useRef<HTMLInputElement>(null)
  const ticket = useRef(0)
  const [source, setSource] = useState<Source | null>(null)
  const [analysis, setAnalysis] = useState<Analysis | null>(null)
  const [busy, setBusy] = useState(false)
  const [account, setAccount] = useState<string | null>(null)
  const [newName, setNewName] = useState<string | null>(null)
  const [newCurrency, setNewCurrency] = useState<string | null>(null)
  const [result, setResult] = useState<{ text: string; bad: boolean; done: boolean } | null>(null)

  const run = (next: Source) => {
    setSource(next)
    setResult(null)
    const mine = (ticket.current += 1)
    void analyze(next).then((outcome) => {
      if (mine === ticket.current) setAnalysis(outcome)
    })
  }
  const onFile = async (file: File | undefined) => {
    if (!file) return
    run({ name: file.name, bytes: await file.arrayBuffer(), encoding: 'utf-8', profile: AUTO, zone: null })
  }

  const parsed = analysis?.ok ? analysis.parsed : null
  const profile = analysis?.ok ? analysis.profile : null
  const defaultZone = CSV_PROFILES.find((entry) => entry.id === profile)?.defaultTimeZone ?? 'UTC'
  const accountId = account ?? accounts[0]?.id ?? NEW_ACCOUNT
  const creating = accountId === NEW_ACCOUNT
  const quote = parsed?.instruments[0]?.quote
  const currency = newCurrency ?? quote ?? 'USDT'
  // 账户名的默认值写进台账（账户是数据），不随界面语言变：仍是中文字面量。
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 台账里的账户名是写下去的数据，不翻（docs/contributing/i18n.md「包里的文案」）
  const accountName = newName ?? (source ? `导入 ${source.name.replace(/\.[^.]+$/, '')}` : '')

  // 写入前的试算：同一套校验与去重，不提交。新账户还没有，全部是新增。
  const dry = useMemo(() => {
    if (!parsed || parsed.errors.length > 0 || parsed.rows.length === 0 || creating) return null
    // version 变了（台账里的记录变了）要重新试算
    void version
    return ledgerOutcome(
      host.ledger.preview(
        {
          type: 'import.commit',
          account: accountId,
          rows: parsed.rows,
          file: parsed.file,
          instruments: parsed.instruments,
        },
        'import',
      ),
    )
  }, [parsed, creating, accountId, version, host.ledger])

  // 试算说全是重复（新增 0 笔）就不用点了：写进去也是 0 笔
  const nothingNew = dry !== null && dry.ok && dry.added === 0
  const canImport =
    parsed !== null && parsed.errors.length === 0 && parsed.rows.length > 0 && !busy && !result?.done && !nothingNew
  const doImport = () => {
    if (!parsed || !canImport) return
    if (creating && accountName.trim() === '') return setResult({ text: t`新账户要有名字`, bad: true, done: false })
    setBusy(true)
    let target = accountId
    let created: string | null = null
    if (creating) {
      const made = host.ledgerAction({ type: 'account.create', name: accountName.trim(), currency, source: 'import' })
      if (!made.ok || !('id' in made) || made.id === undefined) {
        setBusy(false)
        return setResult({ text: made.message ?? t`建不了账户`, bad: true, done: false })
      }
      target = made.id
      created = made.id
    }
    const outcome = host.ledgerAction(
      { type: 'import.commit', account: target, rows: parsed.rows, file: parsed.file, instruments: parsed.instruments },
      'import',
    )
    setBusy(false)
    if (!outcome.ok) {
      // 账户是这一次刚建的而成交没进去：把空账户去掉
      if (created) host.ledgerAction({ type: 'account.delete', account: created })
      return setResult({ text: outcome.message, bad: true, done: false })
    }
    setResult({ text: outcome.message ?? t`已导入`, bad: false, done: true })
  }

  const profileOptions = [
    [
      AUTO,
      profile ? t`自动识别（${CSV_PROFILES.find((entry) => entry.id === profile)?.name ?? profile}）` : t`自动识别`,
    ] as const,
    ...CSV_PROFILES.map((entry) => [entry.id, entry.name] as const),
  ]

  return (
    <>
      <div className="k-dlg-body kc-lt-form kc-lt-import">
        <FormRow label={t`文件`} hint={source ? undefined : t({ message: 'CSV，UTF-8 或 GBK', context: 'tooltip' })}>
          <input
            ref={input}
            type="file"
            accept=".csv,.txt,text/csv"
            className="kc-visually-hidden"
            aria-label={t`选择 CSV 文件`}
            onChange={(event) => {
              void onFile(event.target.files?.[0])
              event.target.value = ''
            }}
          />
          <Button onClick={() => input.current?.click()}>{source ? t`换一个文件…` : t`选择文件…`}</Button>
          {source && <span className="kc-lt-file">{source.name}</span>}
        </FormRow>
        {source && (
          <>
            <FormRow label={t`编码`}>
              <Segmented
                size="sm"
                label={t`文件编码`}
                value={source.encoding}
                options={[
                  ['utf-8', 'UTF-8'],
                  ['gbk', 'GBK'],
                ]}
                onValue={(value) => run({ ...source, encoding: value as 'utf-8' | 'gbk' })}
              />
            </FormRow>
            <FormRow label={t`格式`}>
              <Select
                label={t`文件格式`}
                width={260}
                value={source.profile}
                options={profileOptions}
                onValue={(value) => run({ ...source, profile: value, zone: null })}
              />
            </FormRow>
            {profile === 'binance-um' && (
              <FormRow
                label={t`时区`}
                hint={t({ message: '文件里的时间按它读：UTC、+08:00 或 Asia/Shanghai', context: 'tooltip' })}
              >
                <TextInput
                  aria-label={t`时区`}
                  value={source.zone ?? defaultZone}
                  onChange={(event) => run({ ...source, zone: event.target.value.trim() || null })}
                />
              </FormRow>
            )}
          </>
        )}

        {analysis && !analysis.ok && <FormMessage text={analysis.message} bad />}
        {analysis?.ok && (
          <>
            <section className="kc-lt-section" aria-label={t`列映射`}>
              <h4>{t`列映射`}</h4>
              <ul className="kc-lt-mapping">
                {analysis.preview.mapping.map((entry) => (
                  <li key={entry.field} className={entry.column === null && entry.required ? 'is-bad' : undefined}>
                    <span>{entry.field}</span>
                    <b>{entry.column ?? (entry.required ? t`缺这一列` : t`没有`)}</b>
                  </li>
                ))}
              </ul>
            </section>
            <section className="kc-lt-section" aria-label={t`前几行`}>
              <h4>{t`前 ${Math.min(SAMPLE_ROWS, analysis.preview.rows)} 行（共 ${analysis.preview.rows} 行）`}</h4>
              <div className="kc-lt-sample">
                <table>
                  <thead>
                    <tr>
                      {analysis.preview.headers.map((header, index) => (
                        <th key={index}>{header}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {analysis.preview.sample.map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {analysis.preview.headers.map((_, index) => (
                          <td key={index}>{row[index] ?? ''}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            {!result?.done && (
              <section className="kc-lt-section" aria-label={t`导入结果预览`}>
                <h4>{t`导入预览`}</h4>
                {analysis.parsed.errors.length > 0 ? (
                  <ul className="kc-lt-errors" role="alert">
                    {analysis.parsed.errors.map((error) => (
                      <li key={error}>{error}</li>
                    ))}
                    <li>{t`有错误，整批不能导入。改好文件再选，或换一个格式。`}</li>
                  </ul>
                ) : (
                  <p className="kc-lt-summary">
                    {t`解析出`} <b>{analysis.parsed.rows.length}</b>{' '}
                    {t`${plural(analysis.parsed.rows.length, { other: '笔成交' })}，涉及`}{' '}
                    {analysis.parsed.instruments.length}{' '}
                    {t`${plural(analysis.parsed.instruments.length, { other: '个品种' })}。`}
                    {creating
                      ? ` ${t`目标是新账户，全部会是新增。`}`
                      : dry
                        ? dry.ok
                          ? ` ${
                              dry.conflicts
                                ? t`新增 ${dry.added ?? 0} 笔，重复 ${dry.skipped ?? 0} 笔，冲突 ${dry.conflicts} 笔（同一成交号但价格或数量不同，不写入）。`
                                : t`新增 ${dry.added ?? 0} 笔，重复 ${dry.skipped ?? 0} 笔。`
                            }`
                          : ` ${dry.message}`
                        : ''}
                  </p>
                )}
                {analysis.parsed.warnings.map((warning) => (
                  <p key={warning} className="kc-lt-hint">
                    {warning}
                  </p>
                ))}
                {analysis.parsed.reportedPnl.length > 0 && (
                  <p className="kc-lt-hint">
                    {t`文件里交易所报的已实现盈亏合计 ${formatMoneyList(analysis.parsed.reportedPnl)}：只给你对照，台账按成交自己配对算，不采用它。`}
                  </p>
                )}
              </section>
            )}
            <FormRow
              label={t`导入到`}
              hint={creating ? undefined : t({ message: '导入来源的账户', context: 'tooltip' })}
            >
              <Select
                label={t`目标账户`}
                width={240}
                value={accountId}
                options={[
                  ...accounts.map((entry) => [entry.id, entry.name] as const),
                  [NEW_ACCOUNT, t`新建账户…`] as const,
                ]}
                onValue={setAccount}
              />
            </FormRow>
            {creating && (
              <>
                <FormRow label={t`账户名`}>
                  <TextInput
                    aria-label={t`账户名`}
                    maxLength={64}
                    value={accountName}
                    onChange={(event) => setNewName(event.target.value)}
                  />
                </FormRow>
                <FormRow label={t`账户币种`} hint={t({ message: '盈亏和余额按它算', context: 'tooltip' })}>
                  <TextInput
                    aria-label={t`账户币种`}
                    maxLength={16}
                    value={currency}
                    onChange={(event) => setNewCurrency(event.target.value.toUpperCase())}
                  />
                </FormRow>
              </>
            )}
          </>
        )}
        <FormMessage text={result?.text ?? null} bad={result?.bad} />
      </div>
      <footer className="k-dlg-foot">
        <span className="k-spacer" />
        <Button onClick={onClose}>{result?.done ? t`关闭` : t`取消`}</Button>
        {!result?.done && (
          <Button variant="primary" disabled={!canImport} onClick={doImport}>
            {parsed && parsed.errors.length === 0
              ? t`${plural(dry?.added ?? parsed.rows.length, { other: '导入 # 笔' })}`
              : t`导入`}
          </Button>
        )}
      </footer>
    </>
  )
}
