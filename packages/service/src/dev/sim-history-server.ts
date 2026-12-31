// SPDX-License-Identifier: AGPL-3.0-only
// Stateless fixture for isolated workbench previews. No exchange, ledger or user configuration access.
import { createServer } from 'node:http'
import { register } from 'node:module'
import { z } from 'zod'
import { readJson } from '../credential-admin.ts'
import { listenHttp } from '../listen-http.ts'

register('./ts-resolve.mjs', import.meta.url)
const { simHistory } = await import('./sim-history.ts')
const port = 17637
const origins = new Set(['http://127.0.0.1:17631', 'http://localhost:17631'])
const extra = process.env.KATANA_SIM_HISTORY_ORIGIN
if (extra && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(extra)) origins.add(extra)
const input = z.strictObject({
  symbol: z.string().trim().min(1).max(128),
  reference: z.number().positive(),
  anchorTime: z.int().positive(),
  times: z.array(z.int().positive()).max(2000),
})
const server = createServer(async (req, res) => {
  const { origin, host } = req.headers
  if (!origin || !origins.has(origin) || host !== `127.0.0.1:${port}`) return res.writeHead(403).end()
  if (req.url !== '/sim/history') return res.writeHead(404).end()
  res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Access-Control-Allow-Methods', 'POST')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Cache-Control', 'no-store')
  if (req.method === 'OPTIONS') return res.writeHead(204).end()
  if (req.method !== 'POST') return res.writeHead(405).end()
  try {
    const { symbol, reference, anchorTime, times } = input.parse(await readJson(req, 48 * 1024))
    const closes = simHistory(symbol, reference, anchorTime, times)
    res
      .writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ source: 'simulation', closes: [...closes] }))
  } catch {
    res.writeHead(400).end()
  }
})
await listenHttp(server, port)
console.log(`Simulated historical prices on http://127.0.0.1:${port}/sim/history`)
