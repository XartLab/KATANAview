import './register.mjs'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'

const { buildL0Snapshot } = await import('../../lib/agent-first/l0-snapshot.ts')
const { PANEL_META } = await import('../../lib/panel-meta.ts')
const { runOpeningRoutine } = await import('../../lib/agent-first/flows/opening-routine.ts')
const { flowRunEvidenceSchema, snapshotHash } = await import('../../lib/agent-first/flows/run-evidence.ts')
const { issueFrontmatterSchema } = await import('../../lib/agent-first/flows/declaration.ts')

function printStep(step) {
  console.log(`${step.verb} revision=${step.revision} postcondition=${step.passed ? 'PASS' : 'FAIL'} ${step.assertion}${step.ref ? ` ref=${step.ref}` : ''}`)
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      symbol: { type: 'string' },
      'base-url': { type: 'string', default: 'http://127.0.0.1:3000' },
      'lane-status': { type: 'string', default: 'FIXTURE' },
      'lane-timeout-ms': { type: 'string', default: '10000' },
    },
  })
  if (positionals.length !== 1 || positionals[0] !== 'opening-routine' || !values.symbol?.trim()) {
    throw new Error('Usage: node scripts/agent-first/run-flow.mjs opening-routine --symbol 600519.SS')
  }
  const base = URL.parse(values['base-url'])
  if (!base || base.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) ||
    base.username || base.password || base.pathname !== '/' || base.search || base.hash) {
    throw new Error('--base-url must be a local HTTP origin without credentials')
  }
  const laneStatus = values['lane-status']
  const laneTimeoutMs = Number(values['lane-timeout-ms'])
  if (!['FIXTURE', 'EMPTY'].includes(laneStatus) || !Number.isFinite(laneTimeoutMs) || laneTimeoutMs <= 0) {
    throw new Error('Expected --lane-status FIXTURE|EMPTY and a positive --lane-timeout-ms')
  }
  const markdown = await readFile(new URL('../../lib/agent-first/flows/opening-routine.flow.md', import.meta.url), 'utf8')
  const frontmatter = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1]
  let declaration
  try {
    declaration = issueFrontmatterSchema.parse(JSON.parse(frontmatter ?? 'null'))
  } catch (error) {
    throw new Error('Invalid opening-routine frontmatter', { cause: error })
  }
  if (['done', 'canceled'].includes(declaration.status)) throw new Error('Flow declaration is terminal')
  const runId = randomUUID()
  console.log(`runId=${runId} flow=opening-routine symbol=${values.symbol} mode=FIXTURE PLAYBACK`)

  const snapshot = buildL0Snapshot({
    workspaces: [{ id: 'flow-bootstrap', name: 'CLI fixture 引导', panels: [], containers: [], layout: [] }],
    activeWorkspaceId: 'flow-bootstrap',
    feedStatus: { mode: 'FIXTURE PLAYBACK', quality: 'FIXTURE', protocol: 'kd-protocol v0', seq: 0, clock: 1, replay: false, playing: true },
    replayState: null, tradingLock: { locked: true, paperOnly: true },
    capturedAt: Date.now(), panelMeta: (type) => PANEL_META[type],
  })
  snapshot.feedConnection.lanes = { dom: { status: laneStatus, source: 'CLI fixture bootstrap' } }
  const response = await fetch(new URL('/api/workspace/state', base), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ snapshot }), signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) throw new Error(`state.bootstrap HTTP ${response.status}: ${await response.text()}`)
  const { revision } = await response.json()
  if (!Number.isSafeInteger(revision) || revision <= 0) throw new Error('Invalid bootstrap revision')

  const client = new Client({ name: 'katana-opening-routine', version: '1.0.0' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL('/api/mcp', base)))
    const { tools } = await client.listTools()
    console.log(`MCP tools=${tools.length}`)
    const allowed = new Set([
      'workspace.list', 'workspace.create', 'workspace.switch', 'group.setSymbol',
      'panel.open', 'panel.setGroup', 'state.snapshot', 'evidence.capture',
    ])
    const call = async (name, args) => {
      if (!allowed.has(name)) throw new Error(`Flow verb not allowed: ${name}`)
      const result = await client.callTool({ name, arguments: args })
      if (result.isError) {
        throw new Error(result.content.filter((block) => block.type === 'text').map((block) => block.text).join('\n'))
      }
      // toMcpContent 保留原始动词 JSON；SDK 的 structuredContent 会给数组加对象封装。
      return JSON.parse(result.content.find((block) => block.type === 'text')?.text ?? 'null')
    }
    const bootstrapped = await call('state.snapshot', {})
    const bootstrap = {
      verb: 'state.bootstrap', revision,
      assertion: `fixture snapshot persisted; dom=${laneStatus}; trading locked`,
      passed: snapshotHash(snapshot) === snapshotHash(bootstrapped),
      ref: 'CLI bootstrap via PUT /api/workspace/state; not an L1 verb',
    }
    printStep(bootstrap)
    if (!bootstrap.passed) throw new Error('Bootstrap postcondition failed')
    const result = await runOpeningRoutine({
      call, instrumentCode: values.symbol, name: `${declaration.title} ${runId}`,
      initialRevision: revision, laneTimeoutMs, onStep: printStep,
    })
    if (result.status !== 'done') {
      console.log(`status=failed runId=${runId} error=${result.error}`)
      process.exitCode = 1
      return
    }
    const evidence = flowRunEvidenceSchema.parse({
      runId, flow: 'opening-routine', status: 'done', evidence: result.evidence,
      capturedSnapshot: result.capturedSnapshot, steps: [bootstrap, ...result.steps],
    })
    const directory = new URL('../../data/evidence/', import.meta.url)
    await mkdir(directory, { recursive: true })
    await writeFile(new URL(`${runId}.json`, directory), `${JSON.stringify(evidence, null, 2)}\n`, { flag: 'wx' })
    console.log(`status=done evidence=data/evidence/${runId}.json schema=PASS signedBy=${evidence.evidence.signedBy}`)
  } finally {
    await client.close()
  }
}

try {
  await main()
} catch (error) {
  console.error(`status=failed error=${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
