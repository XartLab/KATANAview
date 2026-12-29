// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Plus } from 'lucide-react'
import { useSelector } from '@tanstack/react-store'
import { type ComponentProps, useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react'
import {
  connectionName,
  customSourceOf,
  splitConnections,
  hasAccount,
  defaultName,
  isLocalPathConnection,
  isPublicMarket,
  PUBLIC_PICKS,
  publicPickOf,
  isProcessConnection,
  needsForm,
  needsSecretsFor,
  newConnection,
  newPublicConnection,
  providerInfo,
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
import { ashareLine, type AshareHistory } from '../../connections/sources/ashare-history'
import { dataHealthClient } from '../../connections/sources/data-health'
import { connectDetected, detectedStore, requestDetected, type Detected } from '../../connections/sources/detected'
import { localService } from '../../connections/service/local-service'
import { SERVICE_PREFIX } from '../../connections/sources/service-sources'
import { sourceHealth, testSource } from '../../connections/sources/source-health'
import { callTdxLocal } from '../../connections/sources/tdx-local'
import { useTdxLocal } from '../../connections/sources/use-tdx-local'
import { Button } from '../../ui/Button'
import { DropdownMenuItem } from '@katana-ui/react'
import type { ConsoleController } from '../../workspace/store'
import { announceConnected } from './connected-notice'
import { ConnectionForm } from './ConnectionForm'
import { ConnectWindow } from './ConnectWindow'
import { CustomSourceEditor } from './CustomSourceEditor'
import { PaperAccountForm } from './PaperAccountForm'
import { PaperAccountRows } from './PaperAccountRows'
import { ProviderLogo } from './ProviderLogo'
import { PAPER, ProviderMark } from './ProviderMark'
import { ProviderPicker, type PickKind } from './ProviderPicker'
import { AccountRow } from './AccountRow'
import { ConnectionRow, type TestResult } from './ConnectionRow'
import { useLocalService, useServiceLink } from './LocalServiceStatus'
import { useOkxAccount, useServiceSourceInfos } from './use-okx-account'
import { useConnectionRows } from './use-connection-rows'
import { addCustomConnection, useCustomSources } from './use-custom-sources'
import { usePaperAccounts } from './use-paper-accounts'
import { customContext } from './use-connection-summary'

// 连接窗里的连接列表（#1458，规格 #1455）：分两块：交易账户（能下单，本机模拟也在里面）和行情数据（只看价格），各有自己的「添加」。
// 选交易所、填 Key、改设置都是盖在列表上的窄窗（ConnectWindow）；错误写在行内或表单里。网页版（没有本机服务）存不了 API Key，会写明。
// 连接窗里没有任何下单入口。

export function ConnectionList({
  controller,
  initialEditing,
  add,
  picking,
  onPicking,
  onClose,
}: {
  controller: ConsoleController
  /** 打开时直接展开设置的那个连接（顶栏状态药丸点的那一行）。 */
  initialEditing?: string | undefined
  /** 打开就进「添加」表单（品种搜索的「添加连接」「无数据源」来的），provider 预选提供方。 */
  add?: { provider?: string; paperMarket?: 'ashare' | 'crypto'; matching?: 'sandbox'; market?: true } | undefined
  /** 正在选提供方（这个窗的「添加」那一页），选的是哪一块；null 是在看列表。 */
  picking: PickKind | null
  onPicking: (picking: PickKind | null) => void
  /** 从空态入口（add 打开的）连上以后关掉连接窗，回到原面板。 */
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
  // 添加先选提供方；预选的提供方要填表（密钥或本机路径）时直接进它的表单。
  const [pick, setPick] = useState<string | null>(
    add?.paperMarket ? PAPER : add?.provider && needsForm(add.provider) ? add.provider : null,
  )
  // 从「在这台电脑上找到了」点开的：表里先填好找到的路径。
  const [prefill, setPrefill] = useState<Record<string, string> | null>(null)
  const { detected } = useSyncExternalStore(detectedStore.subscribe, detectedStore.get, detectedStore.get)
  useEffect(() => {
    if (picking !== null && service.status === 'connected') void requestDetected(localService.endpoint())
  }, [picking, service.status])
  const [droppingTdx, setDroppingTdx] = useState(false)
  // A 股日 K 补到哪天：打开窗口时问一次服务；问不到是 null，那一行只写「已连接」，不编日期。
  const [ashareHistory, setAshareHistory] = useState<AshareHistory | null>(null)
  useEffect(() => {
    if (service.status !== 'connected') return
    let current = true
    void dataHealthClient.ashareHistory().then((history) => {
      if (current) setAshareHistory(history)
    })
    return () => {
      current = false
    }
  }, [service.status])
  const [connected, setConnected] = useState<string | null>(null)
  const [joined, setJoined] = useState<string | null>(null)
  // 从空态入口（账户面板、下单面板的「连接交易账户」）来的：连上就关窗回原面板，用提示告诉人；自己在列表里点「添加」的留在列表里。
  const [fromEntry, setFromEntry] = useState(add !== undefined)
  const succeed = (name: string) => {
    const text = t`已连上 ${name}`
    // 留在列表里的：那一行自己就写着「已连接」，这句只给读屏器。
    if (!fromEntry) return setJoined(text)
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

  // 去选提供方那一页。
  const startAdding = (kind: PickKind) => {
    setConnected(null)
    setNotice(null)
    setFromEntry(false)
    onPicking(kind)
  }
  // 直接填这一家的表（「再绑一个」）。
  const startBinding = (provider: string) => {
    setConnected(null)
    setNotice(null)
    setFromEntry(false)
    setPrefill(null)
    setPick(provider)
  }
  // 在这台电脑上找到的：能直接连的点了就连；QMT 要先说登录的是模拟还是真账户（不猜），带着找到的命令打开它的表。
  const connectFound = async (item: Detected) => {
    setNotice(null)
    if (providerInfo(item.provider).envRequired) {
      setPrefill(item.fields)
      return setPick(item.provider)
    }
    const endpoint = localService.endpoint()
    if (!endpoint) return
    const result = await connectDetected(endpoint, item, controller.connectionAction)
    if (!result.ok) return setNotice(result.message)
    finishAdding()
    succeed(providerName(item.provider))
    void server.refresh()
    void tdx.refresh()
  }
  // 「用本机通达信」：先问服务在这台电脑上找没找到，找到就直接连，没找到才让人填文件夹。
  const linkLocalTdx = async () => {
    await requestDetected(localService.endpoint())
    const item = detectedStore.get().detected?.find((each) => each.provider === 'tdx-local')
    if (item) return connectFound(item)
    startBinding('tdx-local')
  }
  // 免密钥的卡片：点一下就连上。这个提供方已经有一行的就把那行连上，不再加一行重复的。
  const connectKeyless = (provider: string) => {
    if (PUBLIC_PICKS[provider] !== undefined) return connectPublic(PUBLIC_PICKS[provider])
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
    finishAdding()
    succeed(connectionName(connection))
  }

  // 交易所自带的公开行情：一家一行，已经有就把它连上，没有就加上；不问密钥。
  const connectPublic = (provider: string) => {
    const existing = connections.find((item) => item.provider === provider && isPublicMarket(item))
    const connection: Connection = existing ?? newPublicConnection(provider)!
    if (!existing) {
      const added = controller.connectionAction({ type: 'add', connection })
      if (!added.ok) return setNotice(added.message)
    }
    const result = controller.connectionAction({ type: 'setOn', id: connection.id, on: true })
    if (!result.ok) return setNotice(result.message)
    setNotice(null)
    finishAdding()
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

  // 关掉窄窗：从选提供方那一页点开的留在那一页，可以换一家。加好了才回列表。
  const quitAdding = () => setPick(null)
  const finishAdding = () => {
    setPick(null)
    onPicking(null)
  }
  const label = providers.find((item) => item.id === pick)?.name ?? (pick ? providerName(pick) : '')
  const addWindow =
    pick === null ? null : pick === PAPER ? (
      <ConnectWindow title={t`开本机模拟账户`} logo={<ProviderLogo provider={PAPER} />} onClose={quitAdding}>
        <PaperAccountForm
          controller={controller}
          initialMarket={add?.paperMarket}
          onOpened={(id, name) => {
            // 从下单面板来的：选上这个账户、关窗回去接着下单；自己在表里加的留在表里。
            if (fromEntry && id) {
              controller.setTradeAccount(id)
              return onClose()
            }
            finishAdding()
            setConnected(t`已开本机模拟账户「${name}」，在下单面板里选它就能用。`)
          }}
        />
      </ConnectWindow>
    ) : pick === CUSTOM_PROVIDER ? (
      customClient && (
        <ConnectWindow title={t`自定义 API`} wide onClose={quitAdding}>
          <CustomSourceEditor
            client={customClient}
            editing={null}
            onCancel={quitAdding}
            onSaved={(saved) => {
              // 存好的自定义数据源就是列表里的一行，保存即连接（编辑器已经试取通过才存，失败的原因写在表单里、列表不多一行）。
              finishAdding()
              customSourceStore.upsert(saved)
              addCustomConnection(controller, saved.id, saved.name, true)
              succeed(saved.name)
            }}
          />
        </ConnectWindow>
      )
    ) : (
      <ConnectWindow
        title={
          add?.matching && pick === add.provider
            ? t`用本机模拟试跑`
            : hasAccount(pick)
              ? t`绑定 ${label} 账户`
              : t`连接 ${label}`
        }
        logo={<ProviderLogo provider={pick} />}
        onClose={quitAdding}
      >
        <ConnectionForm
          key={pick}
          mode={{
            kind: 'add',
            provider: pick,
            ...(add?.matching && pick === add.provider ? { matching: add.matching } : {}),
            ...(prefill ? { prefill } : {}),
          }}
          providers={providers}
          vault={vaultState}
          controller={controller}
          onPaper={() => setPick(PAPER)}
          onDone={(id, warnings) => {
            finishAdding()
            setSaved((current) => ({ ...current, [id]: warnings }))
            const row = controller.store.state.prefs.connections.find((item) => item.id === id)
            if (row?.provider === 'bit') setConnected(t`BIT 美股配置已保存，连接状态见下方。`)
            else if (row && !isUp(row, linkOf(id))) setStarting(id)
            else if (row) succeed(connectionName(row))
            void server.refresh()
            void tdx.refresh()
          }}
        />
      </ConnectWindow>
    )

  const edited = connections.find((item) => item.id === editing && !isPublicMarket(item))
  const editedCustom = edited ? customSourceOf(edited) : null
  const editedSummary = summaries?.find((item) => item.id === editedCustom)
  const editWindow = !edited ? null : editedCustom !== null ? (
    editedSummary &&
    customClient && (
      <ConnectWindow title={t`设置 ${edited.name}`} wide onClose={() => setEditing(null)}>
        <CustomSourceEditor
          client={customClient}
          editing={editedSummary}
          onSaved={(saved) => {
            setEditing(null)
            customSourceStore.upsert(saved)
            controller.connectionAction({ type: 'update', id: edited.id, patch: { name: saved.name } })
          }}
          onChanged={(changed) => customSourceStore.upsert(changed)}
          onCancel={() => setEditing(null)}
          probe={serviceEndpoint ? sourceProbeClient(serviceEndpoint, CUSTOM_PROBE_PATH) : undefined}
        />
      </ConnectWindow>
    )
  ) : needsForm(edited.provider) ? (
    <ConnectWindow
      title={t`${connectionName(edited)} 设置`}
      logo={<ProviderLogo provider={edited.provider} />}
      onClose={() => setEditing(null)}
    >
      <ConnectionForm
        mode={{ kind: 'edit', connection: edited }}
        providers={providers}
        vault={vaultState}
        controller={controller}
        test={tests[edited.id] ?? null}
        testing={testing === edited.id}
        onTest={() => void runTest(edited)}
        onDone={(id, newWarnings) => {
          setEditing(null)
          setSaved((current) => ({ ...current, [id]: newWarnings }))
          void server.refresh()
          void tdx.refresh()
        }}
      />
    </ConnectWindow>
  ) : null

  if (picking !== null)
    return (
      <div className="kc-conn-scroll">
        {service.status === 'absent' && <NoServiceNote />}
        {notice && (
          <p className="kc-okx-note is-error" role="alert">
            {notice}
          </p>
        )}
        <ProviderPicker
          kind={picking}
          found={(detected ?? []).filter((item) => !connections.some((own) => own.provider === item.provider))}
          onFound={(item) => void connectFound(item)}
          providers={providers}
          custom={customClient !== null}
          added={connections
            .filter((item) => !needsSecretsFor(item))
            .map((item) => (isPublicMarket(item) ? publicPickOf(item.provider)! : item.provider))}
          onPick={(provider) => {
            setNotice(null)
            setPrefill(null)
            if (provider === PAPER || provider === CUSTOM_PROVIDER || needsForm(provider)) setPick(provider)
            else connectKeyless(provider)
          }}
        />
        {addWindow}
      </div>
    )

  const channelsOf = (connection: Connection) => {
    const info = infos.find((item) => item.id === connection.provider) ?? null
    const failure = sources.find((item) => item.id === sourceIdOf(connection))?.failure
    const row =
      needsSecretsFor(connection) && server.rows
        ? (server.rows.rows.find((item) => item.id === connection.id) ?? null)
        : undefined
    const channels = describeConnection(connection, {
      service,
      link: channelLink,
      info,
      failure,
      verifying: testing === connection.id,
      server: row,
      accountLive: account.live,
      custom: customContext(connection, summaries),
      local: tdx.state,
    })
    return { row, channels }
  }
  const row = (
    connection: Connection,
    nested: boolean,
    own: Partial<
      Pick<
        ComponentProps<typeof ConnectionRow>,
        'connectedText' | 'connectedWarn' | 'fixed' | 'placeholder' | 'menu' | 'extra' | 'onToggle'
      >
    > = {},
  ) => {
    const { row, channels } = channelsOf(connection)
    // 保存那一下得到的提醒（如旧连接没能确认是不是同一个账户）连上以后还要看得见。
    const warnings = [...new Set([...(row?.warnings ?? []), ...(saved[connection.id] ?? [])])]
    const customId = customSourceOf(connection)
    return (
      <AccountRow
        // 账户概览按连接订阅：推账户数据的交易所才有；别家、断着的不订。
        account={publicPickOf(connection.provider) && connection.on && row?.active ? connection.id : null}
        source={sourceIdOf(connection)}
        summaryLabel={t`${connectionName(connection)} 账户`}
        key={connection.id}
        connection={connection}
        nested={nested}
        channels={channels}
        warnings={warnings}
        uid={row?.uid}
        test={tests[connection.id] ?? null}
        testing={testing === connection.id}
        onToggle={() => {
          setConnected(null)
          // 点了连接 / 断开，之前的测试结果就过时了：收起来。
          setTests(({ [connection.id]: _gone, ...rest }) => rest)
          // 重新连上就重新试取一次（连着的自定义 API 的灯看这次的结果）。
          if (customId !== null && !connection.on) customSourceStore.setProbe(customId, undefined)
          const result = controller.connectionAction({ type: 'setOn', id: connection.id, on: !connection.on })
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
        onSettings={() => setEditing(connection.id)}
        onDelete={() => remove(connection)}
        {...own}
      />
    )
  }

  const { trading, market, ashare, tdx: localTdx } = splitConnections(connections)
  // A 股只有一行（2026-12-30 用户定）：默认就在；老的数据目录里没有这条连接，也照样摆着，点「连接」就有。
  const tdxName = localTdx ? connectionName(localTdx) : ''
  const ashareRow = () => {
    const base = ashare ?? { ...newConnection({ id: 'ashare', provider: 'ashare' }), on: false }
    const local = localTdx ? channelsOf(localTdx).channels.market : null
    const line = ashareHistory === null ? null : ashareLine(ashareHistory)
    return row(base, false, {
      connectedText: line?.text,
      connectedWarn: line?.warn,
      fixed: true,
      ...(ashare ? {} : { placeholder: true, onToggle: () => connectKeyless('ashare') }),
      menu: localTdx ? (
        <>
          <DropdownMenuItem onSelect={() => setEditing(localTdx.id)}>{t`本机通达信设置…`}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDroppingTdx(true)}>{t`不用本机通达信`}</DropdownMenuItem>
        </>
      ) : (
        <DropdownMenuItem onSelect={() => void linkLocalTdx()}>{t`用本机通达信`}</DropdownMenuItem>
      ),
      extra: (
        <>
          {ashare?.on && line?.note && <p className="kc-okx-note">{line.note}</p>}
          {local?.status.kind === 'error' && (
            <p className="kc-okx-note is-error" role="alert">{t`本机通达信：${local.detail || local.text}`}</p>
          )}
          {droppingTdx && localTdx && (
            <div className="kc-conn-line" role="group" aria-label={t`删除 ${tdxName}`}>
              <p className="kc-conn-confirm">
                {t`删除「${tdxName}」？服务里保存的路径也会一起删掉，通达信的文件不会动。`}
              </p>
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  setDroppingTdx(false)
                  void remove(localTdx).then(setNotice)
                }}
              >
                {t`确认删除`}
              </Button>
              <Button size="sm" onClick={() => setDroppingTdx(false)}>
                {t`取消`}
              </Button>
            </div>
          )}
        </>
      ),
    })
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
        {connected && (
          <p className="kc-okx-note is-ok" role="status">
            {connected}
          </p>
        )}
        <p className="kc-visually-hidden" role="status">
          {joined ?? startedText}
        </p>
        <section className="kc-conn-block" aria-label={t`交易账户`}>
          <header>
            <h3>{t`交易账户`}</h3>
            <Button size="sm" onClick={() => startAdding('account')} aria-label={t`添加交易账户`}>
              <Plus aria-hidden="true" />
              {t`添加`}
            </Button>
          </header>
          {trading.length === 0 && papers.length === 0 ? (
            <div className="kc-conn-none">
              <p>{t`绑一个账户就能下单`}</p>
              <Button variant="primary" onClick={() => startBinding('okx')}>
                {t`绑定 OKX 账户`}
              </Button>
            </div>
          ) : (
            <ul className="kc-conn-rows">
              {trading.map(({ provider, accounts }) => {
                // 本机进程（策略引擎）不是账户：自己一行。
                if (providerInfo(provider).process) return accounts.map((item) => row(item, false))
                const name = providerName(provider)
                return (
                  <li className="kc-conn-group" key={provider} aria-label={t`${name} 的账户`}>
                    <div className="kc-conn-group-head">
                      <ProviderMark provider={provider} size={32} />
                      <b>{name}</b>
                      <Button size="sm" variant="ghost" onClick={() => startBinding(provider)}>
                        <Plus aria-hidden="true" />
                        {t`再绑一个`}
                      </Button>
                    </div>
                    <ul className="kc-conn-rows">{accounts.map((item) => row(item, true))}</ul>
                  </li>
                )
              })}
              <PaperAccountRows controller={controller} accounts={papers} />
            </ul>
          )}
        </section>
        <section className="kc-conn-block" aria-label={t`行情数据`}>
          <header>
            <h3>{t`行情数据`}</h3>
            <Button size="sm" onClick={() => startAdding('market')} aria-label={t`添加行情数据`}>
              <Plus aria-hidden="true" />
              {t`添加`}
            </Button>
          </header>
          <ul className="kc-conn-rows">
            {market.map((item) => row(item, false))}
            {ashareRow()}
          </ul>
        </section>
      </div>
      {addWindow}
      {editWindow}
    </section>
  )
}

function NoServiceNote() {
  const { t } = useLingui()
  return (
    <p className="kc-okx-note is-warn" role="status">
      {t`网页版存不了 API Key：密钥要交给本机服务加密保存。请用桌面版打开 KATANA。看行情不受影响。`}
    </p>
  )
}
