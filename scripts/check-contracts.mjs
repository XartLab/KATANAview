// SPDX-License-Identifier: AGPL-3.0-only
// Polyglot Single-Source-of-Truth Contract Gate (`pnpm lint:contracts`).
// Validates JSON Schema definitions under contracts/json-schema/ against:
//   1. QMT Bridge wire protocol (Python bridges/qmt + TS packages/service/src/exchanges/qmt/protocol.ts + golden fixtures)
//   2. Replay engine fixed-point vectors (TS + Rust packages/replay-engine/src/replay-engine.vectors.json)
//   3. MCP tools envelope (docs/architecture/mcp-tools.contract.json)

import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const DECIMAL_RE = /^-?\d+(\.\d+)?$/
const POS_DECIMAL_RE = /^\d+(\.\d+)?$/
const QMT_SIDES = new Set(['buy', 'sell', 'unknown'])
const QMT_STATUSES = new Set(['working', 'cancelling', 'partial', 'filled', 'canceled', 'rejected', 'unknown'])
const QMT_EVENT_KINDS = new Set(['asset', 'position', 'order', 'trade', 'xt', 'order_error', 'cancel_error'])

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const isInt = (v) => typeof v === 'number' && Number.isInteger(v)
const isDec = (v) => typeof v === 'string' && DECIMAL_RE.test(v)

function validateQmtAsset(a) {
  return isObj(a) && isDec(a.cash) && isDec(a.frozen) && isDec(a.market_value) && isDec(a.total)
}

function validateQmtPosition(p) {
  return isObj(p) && typeof p.code === 'string' && isInt(p.volume) && isInt(p.can_use) && isDec(p.avg_price) && isDec(p.market_value)
}

function validateQmtOrder(o) {
  return (
    isObj(o) &&
    typeof o.order_id === 'string' &&
    typeof o.code === 'string' &&
    QMT_SIDES.has(o.side) &&
    isInt(o.qty) &&
    isDec(o.price) &&
    isInt(o.traded) &&
    isDec(o.avg_price) &&
    QMT_STATUSES.has(o.status) &&
    typeof o.time === 'number'
  )
}

function validateQmtTrade(t) {
  return (
    isObj(t) &&
    typeof t.trade_id === 'string' &&
    typeof t.order_id === 'string' &&
    typeof t.code === 'string' &&
    QMT_SIDES.has(t.side) &&
    isInt(t.qty) &&
    isDec(t.price) &&
    typeof t.time === 'number'
  )
}

export function validateQmtFrame(frame, expectedVersion = 2) {
  if (!isObj(frame) || typeof frame.type !== 'string') return false
  switch (frame.type) {
    case 'hello':
      return (
        frame.v === expectedVersion &&
        typeof frame.account === 'string' &&
        (frame.env === 'sim' || frame.env === 'live') &&
        (frame.xt === 'connected' || frame.xt === 'disconnected') &&
        typeof frame.time === 'number'
      )
    case 'snapshot':
      return (
        typeof frame.id === 'number' &&
        typeof frame.time === 'number' &&
        validateQmtAsset(frame.asset) &&
        Array.isArray(frame.positions) &&
        frame.positions.every(validateQmtPosition) &&
        Array.isArray(frame.orders) &&
        frame.orders.every(validateQmtOrder) &&
        Array.isArray(frame.trades) &&
        frame.trades.every(validateQmtTrade)
      )
    case 'ack':
      if (typeof frame.id !== 'number' || typeof frame.ok !== 'boolean') return false
      if (frame.ok) return frame.order_id === undefined || typeof frame.order_id === 'string'
      return typeof frame.code === 'string' && typeof frame.message === 'string'
    case 'limits':
      return (
        typeof frame.id === 'number' &&
        typeof frame.code === 'string' &&
        (frame.limits === null ||
          (isObj(frame.limits) && isDec(frame.limits.up) && isDec(frame.limits.down) && isDec(frame.limits.pre_close)))
      )
    case 'pong':
      return (frame.id === undefined || frame.id === null || typeof frame.id === 'number') && typeof frame.time === 'number'
    case 'event':
      return isInt(frame.seq) && frame.seq >= 1 && QMT_EVENT_KINDS.has(frame.kind) && isObj(frame.data)
    case 'error':
      return typeof frame.code === 'string' && (frame.message === undefined || typeof frame.message === 'string')
    default:
      return false
  }
}

export function verifyContracts(repoRoot = ROOT) {
  const failures = []
  const schemaPaths = [
    'contracts/json-schema/qmt-bridge-wire.schema.json',
    'contracts/json-schema/replay-engine-vectors.schema.json',
    'contracts/json-schema/mcp-tools-envelope.schema.json',
  ]
  const schemas = {}
  for (const rel of schemaPaths) {
    const parsed = JSON.parse(readFileSync(join(repoRoot, rel), 'utf8'))
    if (typeof parsed.$schema !== 'string' || typeof parsed.$id !== 'string' || typeof parsed.title !== 'string') {
      failures.push(`${rel}: missing required JSON Schema metadata ($schema/$id/title)`)
    }
    schemas[rel] = parsed
  }

  // 1. QMT cross-language version & golden fixture parity
  const qmtSchema = schemas['contracts/json-schema/qmt-bridge-wire.schema.json']
  const expectedVer = qmtSchema['x-protocol-version']
  const pyInit = readFileSync(join(repoRoot, 'bridges/qmt/katanaqmt/__init__.py'), 'utf8')
  const pyVerMatch = /PROTOCOL_VERSION\s*=\s*(\d+)/.exec(pyInit)
  if (!pyVerMatch || Number(pyVerMatch[1]) !== expectedVer) {
    failures.push(`QMT Python PROTOCOL_VERSION mismatch: expected ${expectedVer}`)
  }
  const tsProto = readFileSync(join(repoRoot, 'packages/service/src/exchanges/qmt/protocol.ts'), 'utf8')
  const tsVerMatch = /QMT_PROTOCOL_VERSION\s*=\s*(\d+)/.exec(tsProto)
  if (!tsVerMatch || Number(tsVerMatch[1]) !== expectedVer) {
    failures.push(`QMT TypeScript QMT_PROTOCOL_VERSION mismatch: expected ${expectedVer}`)
  }
  for (const kind of qmtSchema.$defs.eventFrame.properties.kind.enum) {
    if (!tsProto.includes(`z.literal('${kind}')`)) {
      failures.push(`QMT protocol.ts missing event kind literal '${kind}' declared in schema`)
    }
  }
  const golden = JSON.parse(readFileSync(join(repoRoot, 'contracts/fixtures/qmt-bridge-golden.json'), 'utf8'))
  for (const item of golden.validFrames) {
    if (!validateQmtFrame(item.frame, expectedVer)) {
      failures.push(`QMT valid golden fixture '${item.name}' failed contract validation`)
    }
  }
  for (const item of golden.invalidFrames) {
    if (validateQmtFrame(item.frame, expectedVer)) {
      failures.push(`QMT invalid golden fixture '${item.name}' unexpectedly passed contract validation`)
    }
  }

  // 2. Replay engine fixed-point vectors contract
  const vectors = JSON.parse(readFileSync(join(repoRoot, 'packages/replay-engine/src/replay-engine.vectors.json'), 'utf8'))
  if (!isDec(vectors.commissionRate) || !isDec(vectors.commissionPerUnit) || !Array.isArray(vectors.scenarios) || vectors.scenarios.length === 0) {
    failures.push('replay-engine.vectors.json: invalid top-level commission fields or empty scenarios')
  } else {
    for (const sc of vectors.scenarios) {
      if (typeof sc.name !== 'string' || !Array.isArray(sc.orders) || !Array.isArray(sc.prints) || !Array.isArray(sc.expectedEvents)) {
        failures.push(`replay-engine.vectors.json: malformed scenario ${String(sc?.name)}`)
        continue
      }
      for (const o of sc.orders) {
        if (typeof o.id !== 'string' || (o.side !== 'buy' && o.side !== 'sell') || !POS_DECIMAL_RE.test(String(o.qty)) || !isInt(o.placedAtMs)) {
          failures.push(`replay-engine.vectors.json: malformed order in scenario ${sc.name}`)
        }
      }
      for (const p of sc.prints) {
        if (!isInt(p.timeMs) || !isDec(p.price) || !POS_DECIMAL_RE.test(String(p.qty))) {
          failures.push(`replay-engine.vectors.json: malformed print in scenario ${sc.name}`)
        }
      }
      for (const ev of sc.expectedEvents) {
        if (typeof ev.kind !== 'string' || typeof ev.orderId !== 'string' || !isInt(ev.timeMs)) {
          failures.push(`replay-engine.vectors.json: malformed expectedEvent in scenario ${sc.name}`)
        }
      }
    }
  }

  // 3. MCP tools contract envelope
  const mcp = JSON.parse(readFileSync(join(repoRoot, 'docs/architecture/mcp-tools.contract.json'), 'utf8'))
  if (mcp.format !== 'katana-mcp-tools' || !isInt(mcp.version) || mcp.version < 1 || !Array.isArray(mcp.tools) || mcp.tools.length === 0) {
    failures.push('mcp-tools.contract.json: invalid envelope header or empty tools array')
  } else {
    const seen = new Set()
    for (const tool of mcp.tools) {
      if (typeof tool.name !== 'string' || !tool.name || typeof tool.description !== 'string' || !isObj(tool.inputSchema) || tool.inputSchema.type !== 'object') {
        failures.push(`mcp-tools.contract.json: malformed tool entry ${String(tool?.name)}`)
      }
      if (seen.has(tool.name)) failures.push(`mcp-tools.contract.json: duplicate tool name ${tool.name}`)
      seen.add(tool.name)
    }
  }

  return {
    passed: failures.length === 0,
    schemasCount: schemaPaths.length,
    qmtProtocolVersion: expectedVer,
    qmtGoldenValid: golden.validFrames.length,
    qmtGoldenInvalid: golden.invalidFrames.length,
    replayScenarios: Array.isArray(vectors.scenarios) ? vectors.scenarios.length : 0,
    mcpTools: Array.isArray(mcp.tools) ? mcp.tools.length : 0,
    failures,
  }
}

export function run() {
  const result = verifyContracts(ROOT)
  console.log('Polyglot contracts:', JSON.stringify(result))
  if (!result.passed) {
    for (const f of result.failures) console.error('FAIL:', f)
    process.exit(1)
  }
  console.log('Polyglot contract gate PASSED')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run()
}
