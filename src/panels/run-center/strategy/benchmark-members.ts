// SPDX-License-Identifier: AGPL-3.0-only

export function parseMembersCsv(text: string, symbols: string[]) {
  const [header, ...rows] = text.trim().split(/\r?\n/)
  if (
    header
      .split(',')
      .map((s) => s.trim())
      .join(',') !== 'time,symbol,action' ||
    !rows.length
  )
    throw Error()
  const allowed = new Set(symbols)
  const changes = new Map<number, Map<string, string>>()
  for (const row of rows) {
    const [stamp, symbol, action, ...rest] = row.split(',').map((s) => s.trim())
    const time = Date.parse(stamp)
    if (
      rest.length ||
      !Number.isSafeInteger(time) ||
      !/(Z|[+-]\d\d:\d\d)$/.test(stamp) ||
      !allowed.has(symbol) ||
      (action !== 'add' && action !== 'remove')
    )
      throw Error()
    const batch = changes.get(time) ?? new Map<string, string>()
    if (batch.has(symbol)) throw Error()
    batch.set(symbol, action)
    changes.set(time, batch)
  }

  // 同一生效时刻的增删只触发一次调仓。最后一个成分移除后基准全部持有现金。
  const active = new Set<string>()
  return [...changes]
    .sort(([a], [b]) => a - b)
    .map(([time, batch]) => {
      const added: string[] = []
      const removed: string[] = []
      for (const [symbol, action] of batch) {
        if (active.has(symbol) === (action === 'add')) throw Error()
        if (action === 'add') {
          active.add(symbol)
          added.push(symbol)
        } else {
          active.delete(symbol)
          removed.push(symbol)
        }
      }
      const weights = new Map([...active].map((symbol) => [symbol, 1 / active.size] as const))
      return { time, weights, added, removed }
    })
}

export function memberSample(symbols: string[], now: number) {
  const [first, second, third] = symbols
  const start = new Date(now - 2 * 86400000).toISOString()
  const change = new Date(now - 86400000).toISOString()
  const rows = ['time,symbol,action', `${start},${first},add`]
  if (second) rows.push(`${start},${second},add`)
  rows.push(`${change},${first},remove`)
  if (third) rows.push(`${change},${third},add`)
  return rows.join('\r\n')
}
