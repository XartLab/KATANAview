// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import type { CustodyReview, LimitRevision } from '@katanaview/market/wire/trading'
import { usePanelHost } from '../../kit/host'

export type PortfolioAudit = ReturnType<typeof usePortfolioHistory>
export function usePortfolioHistory(ids: string, open: boolean) {
  const { execution } = usePanelHost()
  const [data, setData] = useState<{ ids: string; limits: Map<string, LimitRevision[]>; events: CustodyReview[] }>()
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [revision, refresh] = useState(0)
  useEffect(() => {
    if (!open) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function load() {
      try {
        const limits = new Map<string, LimitRevision[]>()
        const events: CustodyReview[] = []
        for (const account of JSON.parse(ids) as string[]) {
          const revisions: LimitRevision[] = []
          for (let offset = 0; active; offset += 32) {
            const page = await execution.portfolioHistory(account, offset)
            if (!active) return
            if (!page.ok) throw Error()
            events.push(...page.reviews)
            revisions.push(...page.limits)
            if (!page.more) break
          }
          limits.set(account, revisions)
        }
        if (active) {
          setData({ ids, limits, events: events.sort((a, b) => a.updated - b.updated) })
          setFailed(false)
        }
      } catch {
        if (active) setFailed(true)
      } finally {
        if (active) timer = setTimeout(load, 15000)
      }
    }
    void load()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [ids, open, execution, revision])
  const current = data?.ids === ids ? data : undefined
  async function save(input: Parameters<typeof execution.reviewCustody>[0]) {
    if (saving || !current || failed) return false
    setSaving(true)
    try {
      return (await execution.reviewCustody(input)).ok
    } catch {
      return false
    } finally {
      setSaving(false)
      refresh((n) => n + 1)
    }
  }
  return {
    limits: current?.limits,
    events: current?.events ?? [],
    failed,
    disabled: saving || !current || failed,
    refresh: () => refresh((n) => n + 1),
    save,
  }
}
