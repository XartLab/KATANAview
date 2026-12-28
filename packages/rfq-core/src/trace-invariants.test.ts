// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import {
  verifyExecutionGatewayTrace,
  verifyOrderReportTrace,
  verifyRfqLifecycleTrace,
} from './trace-invariants.ts'

describe('L0 runtime trace invariant verifiers', () => {
  it('accepts monotonic order reports and flags fill/state regressions', () => {
    const ok = verifyOrderReportTrace([
      { orderId: 'o1', state: 'working', filledQty: 0 },
      { orderId: 'o1', state: 'partial', filledQty: 1 },
      { orderId: 'o1', state: 'filled', filledQty: 2 },
    ])
    expect(ok.passed).toBe(true)
    expect(ok.violations).toHaveLength(0)

    const bad = verifyOrderReportTrace([
      { orderId: 'o1', state: 'partial', filledQty: 2 },
      { orderId: 'o1', state: 'working', filledQty: 1 },
    ])
    expect(bad.passed).toBe(false)
    expect(bad.violations.map((v) => v.invariant)).toEqual([
      'FilledNeverRegresses',
      'StateNeverRegresses',
    ])
  })

  it('enforces single-fill, TTL expiry, lock, and permission-version stability on RFQ traces', () => {
    const ok = verifyRfqLifecycleTrace([
      {
        requestId: 'r1',
        kind: 'prepare_auth',
        nowMs: 1000,
        quoteExpiresAtMs: 5000,
        quoteStatus: 'received',
        permissionVersion: 3,
        gatewayTradeLocked: false,
      },
      {
        requestId: 'r1',
        kind: 'confirm_fill',
        nowMs: 2000,
        quoteExpiresAtMs: 5000,
        quoteStatus: 'received',
        permissionVersion: 3,
        gatewayTradeLocked: false,
      },
    ])
    expect(ok.passed).toBe(true)

    const bad = verifyRfqLifecycleTrace([
      {
        requestId: 'r2',
        kind: 'prepare_auth',
        nowMs: 1000,
        quoteExpiresAtMs: 2000,
        quoteStatus: 'received',
        permissionVersion: 1,
        gatewayTradeLocked: false,
      },
      {
        requestId: 'r2',
        kind: 'confirm_fill',
        nowMs: 3000,
        quoteExpiresAtMs: 2000,
        quoteStatus: 'expired',
        permissionVersion: 2,
        gatewayTradeLocked: true,
      },
      {
        requestId: 'r2',
        kind: 'confirm_fill',
        nowMs: 3100,
        quoteExpiresAtMs: 2000,
        quoteStatus: 'received',
        permissionVersion: 1,
        gatewayTradeLocked: false,
      },
    ])
    expect(bad.passed).toBe(false)
    const violated = new Set(bad.violations.map((v) => v.invariant))
    expect(violated.has('NoFillAfterExpiry')).toBe(true)
    expect(violated.has('NoFillWhileLocked')).toBe(true)
    expect(violated.has('NoFillOnPermDrift')).toBe(true)
    expect(violated.has('SingleFillPerRfq')).toBe(true)
  })

  it('enforces fail-closed trade lock, margin-mode switch guard, and unmutated Agent approval', () => {
    const ok = verifyExecutionGatewayTrace([
      {
        kind: 'order_accepted',
        lockState: 'locked',
        exposure: 'reduce',
        openPositionCount: 1,
        openOrderCount: 0,
      },
      {
        kind: 'margin_mode_switched',
        lockState: 'unlocked',
        exposure: 'neutral',
        openPositionCount: 0,
        openOrderCount: 0,
      },
      {
        kind: 'agent_order_executed',
        lockState: 'unlocked',
        exposure: 'increase',
        openPositionCount: 0,
        openOrderCount: 0,
        humanApproved: true,
        approvedDigest: 'sha256:abc',
        executedDigest: 'sha256:abc',
      },
    ])
    expect(ok.passed).toBe(true)

    const bad = verifyExecutionGatewayTrace([
      {
        kind: 'order_accepted',
        lockState: 'unreadable',
        exposure: 'increase',
        openPositionCount: 0,
        openOrderCount: 0,
      },
      {
        kind: 'margin_mode_switched',
        lockState: 'unlocked',
        exposure: 'neutral',
        openPositionCount: 1,
        openOrderCount: 0,
      },
      {
        kind: 'agent_order_executed',
        lockState: 'unlocked',
        exposure: 'increase',
        openPositionCount: 0,
        openOrderCount: 0,
        humanApproved: true,
        approvedDigest: 'sha256:abc',
        executedDigest: 'sha256:tampered',
      },
    ])
    expect(bad.passed).toBe(false)
    expect(bad.violations.map((v) => v.invariant)).toEqual([
      'LockedOrUnreadableNeverIncreasesExposure',
      'NoMarginModeSwitchWhileOpen',
      'AgentRequiresUnmutatedApproval',
    ])
  })
})
