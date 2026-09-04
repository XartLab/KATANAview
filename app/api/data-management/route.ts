import { mutationHasSameOrigin, parseDataAction, type DataAction, type DataSchemaTable } from '@/lib/data-management'
import {
  createDataManagementService,
  DataManagementServiceError,
} from '@/lib/data-management-service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_MUTATION_BODY_BYTES = 16 * 1024
const MAX_MUTATIONS_PER_MINUTE = 30
const MAX_CONCURRENT_MUTATIONS = 4
const DESTRUCTIVE_MUTATION_COOLDOWN_MS = 60_000
const DESTRUCTIVE_ACTIONS: Record<DataAction['type'], boolean> = {
  sync: false,
  cancelPipelineJob: false,
  repairDaily: false,
  extendHistory: false,
  clearData: true,
  testEndpoint: false,
  switchEndpoint: false,
  setRealtime: false,
  setDataProviders: false,
  setRealtimeScope: false,
  setQuoteInterval: false,
  refreshIntraday: false,
  setSchedule: false,
  syncIndexInstruments: false,
  syncSymbol: false,
  setPullTypes: false,
  setMinuteSync: false,
  syncMinute: false,
  setPipelineRegime: false,
  setRegimeBatch: false,
  clearMinute: true,
  syncIndexDaily: false,
  setEnrichedBatchSize: false,
  setIndexDailyBatchSize: false,
  createExtension: false,
  updateExtension: false,
  deleteExtension: true,
  runExtension: false,
  testExtensionPull: false,
  fixExtensionSymbol: false,
  rebuildEnriched: false,
  refreshCache: false,
}

class RequestBodyTooLargeError extends Error {}

let lastDestructiveMutationAt = Number.NEGATIVE_INFINITY
let activeMutations = 0
let activeDestructiveMutations = 0
const mutationTimestamps: number[] = []

function noStoreJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

function serviceFailure(error: unknown): Response {
  if (error instanceof DataManagementServiceError) return noStoreJson({ error: error.message }, error.status)
  return noStoreJson({ error: '数据服务请求失败' }, 502)
}

function sameOriginMutation(request: Request): boolean {
  return mutationHasSameOrigin(request) && request.headers.get('sec-fetch-site') !== 'cross-site'
}

async function readMutationBody(request: Request): Promise<unknown> {
  const contentLength = request.headers.get('content-length')
  const declaredLength = contentLength === null ? null : Number(contentLength)
  if (
    declaredLength !== null &&
    (!Number.isSafeInteger(declaredLength) || declaredLength < 0 || declaredLength > MAX_MUTATION_BODY_BYTES)
  ) {
    throw new RequestBodyTooLargeError()
  }
  if (request.body === null) throw new SyntaxError()

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_MUTATION_BODY_BYTES) {
        await reader.cancel()
        throw new RequestBodyTooLargeError()
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown
}

function acquireMutation(action: DataAction): (() => void) | null {
  const now = Date.now()
  const windowStart = now - 60_000
  let expired = 0
  while (expired < mutationTimestamps.length && mutationTimestamps[expired]! <= windowStart) expired += 1
  if (expired > 0) mutationTimestamps.splice(0, expired)

  const destructive = DESTRUCTIVE_ACTIONS[action.type]
  const rateLimited = mutationTimestamps.length >= MAX_MUTATIONS_PER_MINUTE
  const concurrencyLimited = activeMutations >= MAX_CONCURRENT_MUTATIONS
  const destructiveLimited =
    destructive &&
    (activeDestructiveMutations >= 1 || now - lastDestructiveMutationAt < DESTRUCTIVE_MUTATION_COOLDOWN_MS)
  if (rateLimited || concurrencyLimited || destructiveLimited) return null

  mutationTimestamps.push(now)
  activeMutations += 1
  if (destructive) {
    lastDestructiveMutationAt = now
    activeDestructiveMutations += 1
  }
  let released = false
  return () => {
    if (released) return
    released = true
    activeMutations -= 1
    if (destructive) activeDestructiveMutations -= 1
  }
}

function positiveInteger(value: string | null, fallback: number, max: number): number | null {
  if (value === null) return fallback
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= max ? parsed : null
}

export async function GET(request: Request): Promise<Response> {
  const search = new URL(request.url).searchParams
  const view = search.get('view')
  try {
    const service = createDataManagementService()
    if (view === null || view === 'overview') return noStoreJson(await service.getOverview())
    if (view === 'status') return noStoreJson(await service.getDataStatus())
    if (view === 'regime') return noStoreJson(await service.getRegimeCoverage())
    if (view === 'intraday') return noStoreJson(await service.getIntradayStatus())
    if (view === 'preferences') return noStoreJson(await service.getPreferences())
    if (view === 'capabilities') return noStoreJson(await service.getCapabilities())
    if (view === 'capability-matrix') return noStoreJson(await service.getCapabilityMatrix())
    if (view === 'extensions') return noStoreJson(await service.listExtensions())
    if (view === 'endpoints') return noStoreJson(await service.listEndpoints())
    if (view === 'quote-interval') return noStoreJson(await service.getQuoteInterval())
    if (view === 'version') return noStoreJson({ version: await service.getVersion() })
    if (view === 'jobs') {
      const limit = positiveInteger(search.get('limit'), 20, 100)
      return limit === null ? noStoreJson({ error: '任务数量范围无效' }, 400) : noStoreJson(await service.listPipelineJobs(limit))
    }
    if (view === 'job') {
      const id = search.get('id')
      return id === null ? noStoreJson({ error: '缺少任务标识' }, 400) : noStoreJson(await service.getPipelineJob(id))
    }
    if (view === 'schema') {
      const table = search.get('table')
      return table === null
        ? noStoreJson({ error: '缺少数据表标识' }, 400)
        : noStoreJson(await service.getSchema(table as DataSchemaTable))
    }
    return noStoreJson({ error: '不支持的数据视图' }, 400)
  } catch (error) {
    return serviceFailure(error)
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!sameOriginMutation(request)) return noStoreJson({ error: '拒绝跨站请求' }, 403)
  if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
    return noStoreJson({ error: '请求体必须是 JSON' }, 415)
  }

  let input: unknown
  try {
    input = await readMutationBody(request)
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return noStoreJson({ error: '请求体过大' }, 413)
    return noStoreJson({ error: '请求体必须是有效 JSON' }, 400)
  }

  let action: DataAction
  try {
    action = parseDataAction(input)
  } catch (error) {
    const message = error instanceof Error ? error.message : '请求体无效'
    return noStoreJson({ error: message }, 400)
  }

  const releaseMutation = acquireMutation(action)
  if (releaseMutation === null) {
    return Response.json(
      { error: '数据操作过于频繁，请稍后重试' },
      { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } },
    )
  }

  try {
    return noStoreJson(await createDataManagementService().execute(action))
  } catch (error) {
    return serviceFailure(error)
  } finally {
    releaseMutation()
  }
}
