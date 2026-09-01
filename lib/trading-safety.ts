import type { TradingOrderMode, TradingRequestContext } from './trading-order'

export type AuthContextProvider = (request: Request) => Promise<TradingRequestContext | null>

/** No credentials are accepted from order JSON or client assertion headers. */
export function createFailClosedAuthProvider(): AuthContextProvider {
  return async () => null
}

export type ConfirmationState = 'required' | 'issued' | 'consumed' | 'expired'
export type ConfirmationToken = { tokenId: string; actorId: string; mode: TradingOrderMode; expiresAt: number; state: ConfirmationState }

export type ConfirmationStateMachine = {
  issue: (actorId: string, mode: TradingOrderMode, ttlMs?: number) => ConfirmationToken
  consume: (tokenId: string, actorId: string, mode: TradingOrderMode) => boolean
  revokeAll: () => void
}

export function createConfirmationStateMachine(now: () => number = Date.now): ConfirmationStateMachine {
  const tokens = new Map<string, ConfirmationToken>()
  return {
    issue(actorId, mode, ttlMs = 60_000) {
      const token = { tokenId: crypto.randomUUID(), actorId, mode, expiresAt: now() + ttlMs, state: 'issued' as const }
      tokens.set(token.tokenId, token)
      return token
    },
    consume(tokenId, actorId, mode) {
      const token = tokens.get(tokenId)
      if (!token || token.state !== 'issued' || token.actorId !== actorId || token.mode !== mode) return false
      if (now() >= token.expiresAt) { token.state = 'expired'; return false }
      token.state = 'consumed'
      return true
    },
    revokeAll() {
      for (const token of tokens.values()) token.state = 'expired'
    },
  }
}

export type BrokerResult = {
  status: 'accepted' | 'rejected' | 'unavailable'
  reason: string
  clientOrderId?: string
  brokerOrderId?: string
  environment: 'sandbox' | 'canary' | 'live'
}

export type BrokerOrderAdapter = {
  environment: 'sandbox' | 'canary' | 'live'
  place: (order: unknown) => Promise<BrokerResult>
  cancel: (brokerOrderId: string) => Promise<BrokerResult>
}

/** Live implementations are intentionally absent; adapters must be allowlisted by deployment. */
export function createDisconnectedBrokerAdapter(environment: BrokerOrderAdapter['environment'] = 'sandbox'): BrokerOrderAdapter {
  return {
    environment,
    async place() { throw new Error('broker adapter is not configured') },
    async cancel() { throw new Error('broker adapter is not configured') },
  }
}
