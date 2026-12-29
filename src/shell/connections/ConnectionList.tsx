// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ArrowLeft, Plus } from 'lucide-react'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import {
  connectionName,
  customSourceOf,
  type ConnectionEnv,
  defaultName,
  isLocalPathConnection,
  isOkxPublic,
  OKX_PUBLIC_ID,
  isProcessConnection,
  needsForm,
  needsSecretsFor,
  newConnection,
  newPublicConnection,
  providerName,
  sourceIdOf,
  type Connection,
} from '../../connections/connect/connection'
import { CUSTOM_PROVIDER, providerChoices, testedAt } from '../../connections/connect/connection-list'
import { isUp } from '../../connections/connect/connection-next'
import { bitAccount, describeConnection } from '../../connections/connect/connection-state'
import { createConnectionVault } from '../../connections/connect/connection-vault'
import { newConnectionId } from '../../connections/connect/connection-actions'
import type { CustomSourcesClient, CustomSourceSummary } from '../../connections/sources/custom-sources'
import { customSourceStore, probeCustomSource } from '../../connections/sources/custom-source-state'
import { customSourcesClient } from '../../connections/sources/custom-sources'
import { CUSTOM_PROBE_PATH, sourceProbeClient } from '../../connections/sources/source-probe'
import { sourceShortName } from '../../connections/connect/connection-view'
import { useServiceSources } from '../../connections/sources/data-sources'
import { localService } from '../../connections/service/local-service'
import { SERVICE_PREFIX } from '../../connections/sources/service-sources'
import { sourceHealth, testSource } from '../../connections/sources/source-health'
import { callTdxLocal } from '../../connections/sources/tdx-local'
import { useTdxLocal } from '../../connections/sources/use-tdx-local'
import { Button } from '../../ui/Button'
import { iconButtonClass } from '../../ui/IconButton'
import type { ConsoleController } from '../../workspace/store'
import { AccountSummary } from '../AccountSummary'
import { announceConnected } from './connected-notice'
import { ConnectionForm } from './ConnectionForm'
import { CustomSourceEditor } from './CustomSourceEditor'
import { PaperAccountForm } from './PaperAccountForm'
import { PaperAccountRows } from './PaperAccountRows'
import { ProviderCards } from './ProviderCards'
import { PAPER } from './ProviderMark'
import { ConnectionRow, type TestResult } from './ConnectionRow'
import { useLocalService, useServiceLink } from './LocalServiceStatus'
import { useOkxAccount, useServiceSourceInfos } from './use-okx-account'
import { useConnectionRows } from './use-connection-rows'
import { addCustomConnection, useCustomSources } from './use-custom-sources'
import { usePaperAccounts } from './use-paper-accounts'
import { customContext } from './use-connection-summary'

// 连接窗里的连接表（#1458，规格 #1455）：一行一个连接，模拟盘账户也在里面；表在上、「添加连接」在底部左边，照 ATAS X 的
// Connections 窗（help.atas.net 72000612212，2026-12-30 读）。添加是整屏换过去的一页（先选提供方，再填表），不叠在表上面。
// 设置在那一行下面展开；错误写在行内或表单里，不弹单独的对话框。网页版（没有本机服务）存不了 API Key，会写明。
// 连接窗里没有任何下单入口。

export function ConnectionList({
  controller,
  initialEditing,
  add,
  onClose,
}: {
  controller: ConsoleController
  /** 打开时直接展开设置的那个连接（顶栏状态药丸点的那一行）。 */
  initialEditing?: string | undefined
  /** 打开就进「添加」表单（品种搜索的「添加连接」「无数据源」来的），provider 预选提供方。 */
  add?: { provider?: string; paperMarket?: 'ashare' | 'crypto'; matching?: 'sandbox' } | undefined
  /** 从空态入口（add 打开的）连上以后关掉连接窗，回到原面板；底部「完成」也是它。 */
  onClose: () => void
}) {
  const { t } = useLingui()
  const connections = useSelector(controller.store, (state) => state.prefs.connections)
  const service = useLocalService()
  const channelLink = useServiceLink()
  const infos = useServiceSourceInfos()
  const sources = useServiceSources()
  const server = useConnectionRows()
  const account = useOkxAccount()
  const [adding, setAdding] = useState(add !== undefined)
  // 添加的第一屏是提供方卡片（#1671）；预选的提供方要填表（密钥或本机路径）时直接进它的表单（免密钥的还是给卡片：点一下就连）。
  const [pick, setPick] = useState<string | null>(
    add?.paperMarket ? PAPER : add?.provider && needsForm(add.provider) ? add.provider : null,
  )
  const [fromCards, setFromCards] = useState(pick === null)
  const [pickEnv, setPickEnv] = useState<ConnectionEnv | undefined>(undefined)
  const [connected, setConnected] = useState<string | null>(null)
  // 从空态入口（账户面板、下单面板的「连接交易账户」）来的：连上就关窗回原面板，用提示告诉人；自己在列表里点「添加」的留在列表里。
  const [fromEntry, setFromEntry] = useState(add !== undefined)
  const succeed = (name: string) => {
    const text = t`已连上 ${name}`
    if (!fromEntry) return setConnected(text)
    announceConnected(text)
    onClose()
  }
  const [editing, setEditing] = useState<string | null>(initialEditing ?? null)
  const [testing, setTesting] = useState<string | null>(null)
  const [tests, setTests] = useState<Record<string, TestResult>>({})
  const [saved, setSaved] = useState<Record<string, string[]>>({})
  const [notice, setNotice] = useState<string | null>(null)
  const { summaries } = useCustomSources(controller)
  const papers = usePaperAccounts(controller)
  // 本机进程（策略引擎）存好了只是交给服务去起，起没起来要看服务里这一行：没起来就留在表里说原因，不能先说「已连上」。
  const [starting, setStarting] = useState<string | null>(null)
  const linkOf = (id: string | null) => server.rows?.rows.find((item) => item.id === id)?.link
  const started = connections.find((item) => item.id === starting && isUp(item, linkOf(item.id)))
  const startedText = started ? t`已连上 ${connectionName(started)}` : null
  const onStarted = useEffectEvent((text: string) => {
    announceConnected(text)
    onClose()
  })
  useEffect(() => {
    if (startedText !== null && fromEntry) onStarted(startedText)
  }, [startedText, fromEntry])
  // 本地通达信的路径在服务里：有这样的连接才问服务现状（行的灯看它）。
  const tdx = useTdxLocal(connections.some(isLocalPathConnection), service.status === 'connected')

  const providers = providerChoices(
    sources.map((source) => ({ id: source.id.slice(SERVICE_PREFIX.length), name: sourceShortName(source) })),
  )
  const vaultState = server.rows?.vault ?? null
  // 自定义数据源的配置与 token 在本机服务那边，没连上服务就没有「自定义 API…」这一项。
  const serviceEndpoint = service.status === 'connected' ? localService.endpoint() : null
  const customClient = serviceEndpoint ? customSourcesClient(serviceEndpoint) : null

  const startAdding = () => {
    setConnected(null)
    setFromEntry(false)
    setPick(null)
    setFromCards(true)
    setAdding(true)
  }
  // 免密钥的卡片：点一下就连上。这个提供方已经有一行的就把那行连上，不再加一行重复的。
  const connectKeyless = (provider: string) => {
    if (provider === OKX_PUBLIC_ID) return connectOkxPublic()
    const label = providers.find((item) => item.id === provider)?.name
    const existing = connections.find((item) => item.provider === provider)
    const connection =
      existing ?? newConnection({ id: newConnectionId(), provider, name: defaultName(provider, 'live', label) })
    if (!existing) {
      const added = controller.connectionAction({ type: 'add', connection })
      if (!added.ok) return setNotice(added.message)
    }
    const result = controller.connectionAction({ type: 'setOn', id: connection.id, on: true })
    if (!result.ok) return setNotice(result.message)
    setNotice(null)
    setAdding(false)
    succeed(connectionName(connection))
  }

  // OKX 公开行情：固定一行（id okx-public），已经有就把它连上，没有就加上；不问密钥。
  const connectOkxPublic = () => {
    const existing = connections.find(isOkxPublic)
    const connection: Connection = existing ?? newPublicConnection('okx')!
    if (!existing) {
      const added = controller.connectionAction({ type: 'add', connection })
      if (!added.ok) return setNotice(added.message)
    }
    const result = controller.connectionAction({ type: 'setOn', id: connection.id, on: true })
    if (!result.ok) return setNotice(result.message)
    setNotice(null)
    setAdding(false)
    succeed(connectionName(connection))
  }

  const runTest = async (connection: Connection) => {
    setTesting(connection.id)
    setTests(({ [connection.id]: _gone, ...rest }) => rest)
    const customId = customSourceOf(connection)
    if (customId !== null) {
      const summary = summaries?.find((item) => item.id === customId)
      const result: TestResult = !customClient
        ? { ok: false, text: t`连不上本机服务，测不了：请用桌面版打开 KATANA。` }
        : !summary
          ? { ok: false, text: t`本机服务里没有这个数据源的配置，测不了。` }
          : await testCustom(customClient, summary)
      setTests((current) => ({ ...current, [connection.id]: result }))
      setTesting(null)
      return
    }
    if (isLocalPathConnection(connection)) {
      // 本地通达信：让服务重新读一遍目录（路径在不在、读得了、像不像 vipdoc），这就是测试。
      const endpoint = localService.endpoint()
      const checked = endpoint ? await callTdxLocal(endpoint, 'GET') : null
      const result: TestResult = !checked
        ? { ok: false, text: t`连不上本机服务，测不了：请用桌面版打开 KATANA。` }
        : !checked.ok
          ? { ok: false, text: t`测试没通过：${checked.message}` }
          : checked.state === 'ready'
            ? { ok: true, text: t`${testedAt()} 测试通过：读到了通达信的 vipdoc 文件夹。` }
            : { ok: false, text: t`测试没通过：${checked.reason ?? t`服务里没有这个路径`}` }
      await tdx.refresh()
      setTests((current) => ({ ...current, [connection.id]: result }))
      setTesting(null)
      return
    }
    if (isProcessConnection(connection) || connection.provider === 'bit') {
      // 既有 BIT 连接只查服务端的同步状态；密钥校验在配置表单内。
      const endpoint = localService.endpoint()
      const listed = endpoint ? await createConnectionVault(endpoint).list() : null
      const row = listed?.ok ? listed.rows.find((item) => item.id === connection.id) : undefined
      const bit = bitAccount(row)
      const result: TestResult = !listed
        ? { ok: false, text: t`连不上本机服务，测不了：请用桌面版打开 KATANA。` }
        : !listed.ok
          ? { ok: false, text: t`测试没通过：${listed.message}` }
          : connection.provider === 'bit'
            ? bit.status.kind === 'connected'
              ? { ok: true, text: t`${testedAt()} BIT 账户已连接，只读同步。` }
              : { ok: false, text: bit.detail || t`BIT 账户尚未连接。` }
            : row?.link === 'running'
              ? { ok: true, text: t`${testedAt()} 测试通过：进程在跑。` }
              : { ok: false, text: t`测试没通过：${row?.reason ?? t`进程没有在跑`}` }
      await server.refresh()
      setTests((current) => ({ ...current, [connection.id]: result }))
      setTesting(null)
      return
    }
    const source = sources.find((item) => item.id === sourceIdOf(connection))
    let result: TestResult
    if (localService.endpoint() === null)
      result = { ok: false, text: t`连不上本机服务，测不了：请用桌面版打开 KATANA。` }
    else if (!source) result = { ok: false, text: t`本机服务没有这个数据源，测不了。` }
    else if (await testSource(connection.provider, () => source.directory())) {
      // 只测了行情请求；要密钥的连接，账户权限在保存密钥时已经验过，这里没有重测（说清测了什么，#1649）。
      const at = testedAt()
      result = needsSecretsFor(connection)
        ? { ok: true, text: t`${at} 测试通过：行情请求成功。账户权限在保存密钥时验过，这次没有重测。` }
        : { ok: true, text: t`${at} 测试通过：行情请求成功。` }
    } else {
      const reason = sourceHealth.get(connection.provider)?.text ?? ''
      result = { ok: false, text: t`测试没通过：${reason}` }
    }
    await server.refresh()
    setTests((current) => ({ ...current, [connection.id]: result }))
    setTesting(null)
  }

  // 自定义 API 的测试：对配置里第一个数据集试取一次（用服务里存着的 token）；结果同时是行情灯的依据。
  const testCustom = async (client: CustomSourcesClient, summary: CustomSourceSummary): Promise<TestResult> => {
    customSourceStore.setProbe(summary.id, undefined)
    const probe = await probeCustomSource(client, summary)
    if (probe.kind === 'ok') return { ok: true, text: t`${testedAt()} 测试通过：取到 ${probe.rows} 行。` }
    const reason = probe.kind === 'fail' ? probe.message : ''
    return { ok: false, text: t`测试没通过：${reason}` }
  }

  // 删除：要密钥的先删服务里的密钥，删掉了才删连接；密钥删不掉就留着连接，免得密钥留在服务里却没人管。
  const remove = async (connection: Connection): Promise<string | null> => {
    const customId = customSourceOf(connection)
    if (customId !== null) {
      if (!customClient) return t`连不上本机服务，数据源的配置和 token 删不掉，所以这一行先留着。`
      const removed = await customClient.remove(customId)
      if (!removed.ok) return 'message' in removed ? removed.message : t`没有删掉`
      // 先从清单里去掉再删这一行：对账的 effect 看到清单里没有就不会把这一行补回来。
      customSourceStore.remove(customId)
      const result = controller.connectionAction({ type: 'remove', id: connection.id })
      return result.ok ? null : (result.message ?? t`没有删掉`)
    }
    // 本地通达信的路径只存在服务里：删连接时一起删，删不掉就留着连接，免得路径留在服务里却没人管。
    if (isLocalPathConnection(connection)) {
      const endpoint = localService.endpoint()
      if (!endpoint) return t`连不上本机服务，保存的路径删不掉，所以连接先留着。`
      const cleared = await callTdxLocal(endpoint, 'DELETE')
      if (!cleared.ok) return cleared.message
      void tdx.refresh()
    }
    if (needsSecretsFor(connection)) {
      const endpoint = localService.endpoint()
      if (!endpoint) return t`连不上本机服务，保存的密钥删不掉，所以连接先留着。`
      const result = await createConnectionVault(endpoint).remove(connection)
      if (!result.ok) return result.message
    }
    const result = controller.connectionAction({ type: 'remove', id: connection.id })
    await server.refresh()
    return result.ok ? null : (result.message ?? t`没有删掉`)
  }

  const cancelAdding = () => (pick !== null && fromCards ? setPick(null) : setAdding(false))
  // 左上角返回退一步；表单里的「取消」是不加了，直接回到表。
  const quitAdding = () => setAdding(false)
  const openPaper = () => {
    setPick(PAPER)
    setFromCards(false)
    setAdding(true)
  }
  if (adding) {
    // 有选环境的（OKX、QMT）标题不写死环境：表单里能换。
    const label = providers.find((item) => item.id === pick)?.name
    const title =
      pick === null
        ? t`添加连接`
        : pick === PAPER
          ? t`开模拟盘账户`
          : pick === CUSTOM_PROVIDER
            ? t`自定义 API`
            : add?.matching && pick === add.provider
              ? t`用本机模拟试跑`
              : t`添加连接 · ${label ?? providerName(pick)}`
    return (
      <AddPage title={title} onBack={cancelAdding}>
        {service.status === 'absent' && <NoServiceNote />}
        {notice && (
          <p className="kc-okx-note is-error" role="alert">
            {notice}
          </p>
        )}
        {pick === null && (
          <ProviderCards
            providers={providers}
            custom={customClient !== null}
            paper
            added={connections
              .filter((item) => !needsSecretsFor(item))
              .map((item) => (isOkxPublic(item) ? OKX_PUBLIC_ID : item.provider))}
            onPick={(provider, env) => {
              setPickEnv(env)
              setNotice(null)
              if (
                provider === PAPER ||
                provider === CUSTOM_PROVIDER ||
                (provider !== OKX_PUBLIC_ID && needsForm(provider))
              )
                setPick(provider)
              else connectKeyless(provider)
            }}
          />
        )}
        {pick === PAPER && (
          <PaperAccountForm
            controller={controller}
            initialMarket={add?.paperMarket}
            onCancel={quitAdding}
            onOpened={(id, name) => {
              // 从下单面板来的：选上这个账户、关窗回去接着下单；自己在表里加的留在表里。
              if (fromEntry && id) {
                controller.setTradeAccount(id)
                return onClose()
              }
              setAdding(false)
              setConnected(t`已开模拟盘账户「${name}」，在下单面板里选它就能用。`)
            }}
          />
        )}
        {pick === CUSTOM_PROVIDER && customClient && (
          <section className="kc-conn-form is-page" aria-label={t`添加连接`}>
            <div className="kc-conn-form-wide">
              <CustomSourceEditor
                client={customClient}
                editing={null}
                onCancel={quitAdding}
                onSaved={(saved) => {
                  // 存好的自定义数据源就是列表里的一行，保存即连接（编辑器已经试取通过才存，失败的原因写在表单里、列表不多一行）。
                  setAdding(false)
                  customSourceStore.upsert(saved)
                  addCustomConnection(controller, saved.id, saved.name, true)
                  succeed(saved.name)
                }}
              />
            </div>
          </section>
        )}
        {pick !== null && pick !== CUSTOM_PROVIDER && pick !== PAPER && (
          <ConnectionForm
            key={`${pick}-${pickEnv ?? ''}`}
            mode={{
              kind: 'add',
              provider: pick,
              ...(pickEnv ? { env: pickEnv } : {}),
              ...(add?.matching && pick === add.provider ? { matching: add.matching } : {}),
            }}
            providers={providers}
            vault={vaultState}
            controller={controller}
            onCancel={quitAdding}
            onPaper={openPaper}
            onDone={(id, warnings) => {
              setAdding(false)
              setSaved((current) => ({ ...current, [id]: warnings }))
              const row = controller.store.state.prefs.connections.find((item) => item.id === id)
              if (row?.provider === 'bit') setConnected(t`BIT 美股配置已保存，连接状态见下方。`)
              else if (row && !isUp(row, linkOf(id))) setStarting(id)
              else if (row) succeed(connectionName(row))
              void server.refresh()
              void tdx.refresh()
            }}
          />
        )}
      </AddPage>
    )
  }
  return (
    <section className="kc-conn-list" aria-label={t`连接列表`}>
      <div className="kc-conn-scroll">
        {service.status === 'absent' && <NoServiceNote />}
        {notice && (
          <p className="kc-okx-note is-error" role="alert">
            {notice}
          </p>
        )}
        {(connected ?? startedText) && (
          <p className="kc-okx-note is-ok" role="status">
            {connected ?? startedText}
          </p>
        )}
        {connections.length === 0 && papers.length === 0 ? (
          <div className="kc-conn-empty" role="status">
            <b>{t`还没有连接`}</b>
            <p>{t`点「添加连接」，选一个就能连。`}</p>
          </div>
        ) : (
          <div className="kc-conn-table">
            {/* 表头给眼睛看；每一格自己带读屏名字。 */}
            <div className="kc-conn-cells kc-conn-thead" aria-hidden="true">
              <span>{t({ message: '名称', context: '连接名称' })}</span>
              <span>{t`类型`}</span>
              <span>{t`状态`}</span>
              <span>{t`自动连接`}</span>
              <span />
              <span />
            </div>
            <ul className="kc-conn-rows">
              {connections.map((connection) => {
                const info = infos.find((item) => item.id === connection.provider) ?? null
                const failure = sources.find((item) => item.id === sourceIdOf(connection))?.failure
                const row =
                  needsSecretsFor(connection) && server.rows
                    ? (server.rows.rows.find((item) => item.id === connection.id) ?? null)
                    : undefined
                const heldBy = row?.heldBy ? connections.find((item) => item.id === row.heldBy) : undefined
                const channels = describeConnection(connection, {
                  service,
                  link: channelLink,
                  info,
                  failure,
                  verifying: testing === connection.id,
                  server: row,
                  holderName: heldBy ? connectionName(heldBy) : undefined,
                  accountLive: account.live,
                  custom: customContext(connection, summaries),
                  local: tdx.state,
                })
                const warnings = [...new Set([...(row?.warnings ?? []), ...(saved[connection.id] ?? [])])]
                const customId = customSourceOf(connection)
                const editingCustom =
                  customId === null ? null : (summaries?.find((item) => item.id === customId) ?? null)
                const showSummary =
                  connection.provider !== 'bit' &&
                  connection.on &&
                  row?.active &&
                  account.live &&
                  account.state !== null
                return (
                  <ConnectionRow
                    key={connection.id}
                    connection={connection}
                    channels={channels}
                    warnings={warnings}
                    uid={row?.uid}
                    test={tests[connection.id] ?? null}
                    testing={testing === connection.id}
                    summary={
                      showSummary && account.state ? (
                        <AccountSummary state={account.state} label={t`${connectionName(connection)} 账户`} />
                      ) : null
                    }
                    form={
                      editing !== connection.id ? null : customId !== null ? (
                        editingCustom && customClient ? (
                          <CustomSourceEditor
                            client={customClient}
                            editing={editingCustom}
                            onSaved={(saved) => {
                              setEditing(null)
                              customSourceStore.upsert(saved)
                              controller.connectionAction({
                                type: 'update',
                                id: connection.id,
                                patch: { name: saved.name },
                              })
                            }}
                            onChanged={(changed) => customSourceStore.upsert(changed)}
                            onCancel={() => setEditing(null)}
                            probe={serviceEndpoint ? sourceProbeClient(serviceEndpoint, CUSTOM_PROBE_PATH) : undefined}
                          />
                        ) : null
                      ) : (
                        <ConnectionForm
                          mode={{ kind: 'edit', connection }}
                          providers={providers}
                          vault={vaultState}
                          controller={controller}
                          onCancel={() => setEditing(null)}
                          onAddAccount={() => {
                            setEditing(null)
                            startAdding()
                            setPickEnv(undefined)
                            setPick(connection.provider)
                          }}
                          onDone={(id, newWarnings) => {
                            setEditing(null)
                            setSaved((current) => ({ ...current, [id]: newWarnings }))
                            void server.refresh()
                            void tdx.refresh()
                          }}
                        />
                      )
                    }
                    onToggle={() => {
                      setConnected(null)
                      // 点了连接 / 断开，之前的测试结果就过时了：收起来。
                      setTests(({ [connection.id]: _gone, ...rest }) => rest)
                      // 重新连上就重新试取一次（连着的自定义 API 的灯看这次的结果）。
                      if (customId !== null && !connection.on) customSourceStore.setProbe(customId, undefined)
                      const result = controller.connectionAction({
                        type: 'setOn',
                        id: connection.id,
                        on: !connection.on,
                      })
                      setNotice(result.ok ? null : (result.message ?? null))
                    }}
                    onRestart={() => {
                      controller.connectionAction({ type: 'setOn', id: connection.id, on: false })
                      const result = controller.connectionAction({ type: 'setOn', id: connection.id, on: true })
                      setNotice(result.ok ? null : (result.message ?? null))
                    }}
                    onAutoConnect={(next) =>
                      controller.connectionAction({ type: 'update', id: connection.id, patch: { autoConnect: next } })
                    }
                    onTest={() => void runTest(connection)}
                    onSettings={() => setEditing(editing === connection.id ? null : connection.id)}
                    onDelete={() => remove(connection)}
                  />
                )
              })}
              <PaperAccountRows controller={controller} accounts={papers} />
            </ul>
          </div>
        )}
      </div>
      <footer className="kc-conn-foot">
        <Button variant="primary" onClick={startAdding}>
          <Plus aria-hidden="true" />
          {t`添加连接`}
        </Button>
        <Button onClick={onClose}>{t`完成`}</Button>
      </footer>
    </section>
  )
}

/** 添加：整屏换过去的一页，左上角返回。 */
function AddPage({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  const { t } = useLingui()
  return (
    <div className="kc-conn-list">
      <div className="kc-conn-scroll">
        <header className="kc-conn-subhead">
          <button type="button" className={iconButtonClass()} aria-label={t`返回`} title={t`返回`} onClick={onBack}>
            <ArrowLeft />
          </button>
          <h3>{title}</h3>
        </header>
        {children}
      </div>
    </div>
  )
}

function NoServiceNote() {
  const { t } = useLingui()
  return (
    <p className="kc-okx-note is-warn" role="status">
      {t`网页版存不了 API Key：密钥要交给本机服务加密保存。请用桌面版打开 KATANA；没有 Key 的公开行情不受影响。`}
    </p>
  )
}
