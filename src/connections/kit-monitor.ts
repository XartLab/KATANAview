// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { validateEndpoint, type ServiceEndpoint } from './local-service'

const scale = z.enum(['1m', '3m', '5m', '15m', '1h', '4h', '12h', '1d', '3d'])
const native = z.enum(['1m', '5m', '15m', '1h', '1d'])
const steps = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '1d': 86_400_000 } as const
const timestamp = z.number().int().nonnegative().max(8_640_000_000_000_000)
const rowSchema = z
  .object({
    symbol: z.enum(['BTC-USDT-SWAP', 'ETH-USDT-SWAP']),
    scale,
    nativeScale: native,
    status: z.enum(['pending', 'loading', 'ready', 'insufficient_forecast_coverage', 'error', 'stale']),
    message: z.string().optional(),
    mode: z.enum(['native', 'derived']).optional(),
    inputClose: z.number().positive().finite().optional(),
    inputEnd: timestamp.optional(),
    generatedAt: timestamp.optional(),
    targetStart: timestamp.optional(),
    targetEnd: timestamp.optional(),
    forecastEnd: timestamp.optional(),
    history: z
      .array(z.tuple([timestamp, z.number(), z.number(), z.number(), z.number(), z.number(), z.literal('1')]))
      .max(150)
      .optional(),
    trajectory: z
      .object({
        times: z.array(timestamp).min(1).max(1000),
        paths: z.array(z.array(z.number().positive().finite()).min(1).max(1000)).min(1).max(64),
      })
      .optional(),
    samples: z.number().int().positive().optional(),
    close: z
      .object({
        q05: z.number().positive().finite(),
        q50: z.number().positive().finite(),
        q95: z.number().positive().finite(),
      })
      .optional(),
  })
  .superRefine((row, context) => {
    if (row.status !== 'ready') return
    if (
      !row.close ||
      row.inputEnd === undefined ||
      row.inputClose === undefined ||
      row.generatedAt === undefined ||
      row.targetStart === undefined ||
      row.targetEnd === undefined ||
      row.samples === undefined ||
      !row.history ||
      row.history.length === 0 ||
      !row.trajectory ||
      row.trajectory.paths.length !== row.samples ||
      row.history.at(-1)![0] + steps[row.nativeScale] !== row.inputEnd ||
      row.history.at(-1)![4] !== row.inputClose ||
      row.trajectory.times.some((time, index) => time !== row.inputEnd! + (index + 1) * steps[row.nativeScale]) ||
      row.trajectory.paths.some((path) => path.length !== row.trajectory!.times.length) ||
      !row.mode ||
      row.close.q05 > row.close.q50 ||
      row.close.q50 > row.close.q95 ||
      row.targetStart < row.inputEnd ||
      row.targetEnd <= row.targetStart ||
      (row.mode === 'native') !== (row.scale === row.nativeScale)
    )
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'KiT forecast has invalid provenance or timing' })
  })
const snapshotSchema = z.object({
  status: z.enum(['idle', 'starting', 'running', 'error']),
  source: z.literal('OKX public'),
  message: z.string().optional(),
  rows: z.array(rowSchema).max(18),
})
export type KitSnapshot = z.infer<typeof snapshotSchema>
export type KitRow = z.infer<typeof rowSchema>

export async function requestKit(
  endpoint: ServiceEndpoint,
  action: 'start' | 'stop' | 'status',
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<KitSnapshot> {
  const safe = validateEndpoint(endpoint)
  if (!safe) throw new Error('本机服务地址不合法')
  const response = await fetchImpl(`${safe.url}/kit/${action}`, {
    method: action === 'status' ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${safe.token}` },
    cache: 'no-store',
    signal,
  })
  if (!response.ok) throw new Error(`本机 KiT 服务返回 ${response.status}`)
  const result = snapshotSchema.safeParse(await response.json())
  if (!result.success) throw new Error('本机 KiT 服务返回了不合法的数据')
  return result.data
}
