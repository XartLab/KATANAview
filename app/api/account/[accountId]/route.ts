import { createAliceUTAClient, type AliceUTAClient } from '@/lib/alice-uta-client'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const noStore = { 'Cache-Control': 'no-store' }
type Resource = 'account' | 'balances' | 'positions' | 'orders' | 'fills' | 'quote' | 'historical' | 'health'

function statusCode(status: 'LIVE' | 'UNAVAILABLE'): number {
  return status === 'LIVE' ? 200 : 503
}

function resourceOf(value: string | null): Resource {
  switch (value) {
    case 'balances': case 'positions': case 'orders': case 'fills':
    case 'quote': case 'historical': case 'health': return value
    default: return 'account'
  }
}

export function createAccountResourceHandler(client: AliceUTAClient) {
  return async function GET(request: Request, context: { params: Promise<{ accountId: string }> }): Promise<Response> {
    const { accountId } = await context.params
    const url = new URL(request.url)
    const resource = resourceOf(url.searchParams.get('resource'))
    let result
    switch (resource) {
      case 'balances': result = await client.getBalances(accountId); break
      case 'positions': result = await client.getPositions(accountId, url.searchParams.get('subAccountId') ?? undefined); break
      case 'orders': {
        const ids = url.searchParams.get('ids')?.split(',').map((id) => id.trim()).filter(Boolean)
        result = await client.getOrders(accountId, ids)
        break
      }
      case 'fills': result = await client.getFills(accountId, Number(url.searchParams.get('limit')) || undefined); break
      case 'quote': result = await client.getQuote(accountId, url.searchParams.get('symbol') ?? ''); break
      case 'historical': {
        let contract: unknown = {}
        let params: unknown = {}
        try { contract = JSON.parse(url.searchParams.get('contract') ?? '{}') } catch { /* client returns explicit unavailable */ }
        try { params = JSON.parse(url.searchParams.get('params') ?? '{}') } catch { /* client returns explicit unavailable */ }
        result = await client.getHistorical(accountId, { contract, params })
        break
      }
      case 'health': result = await client.getHealth(accountId); break
      default: result = await client.getAccount(accountId)
    }
    return Response.json(result, { status: statusCode(result.status), headers: noStore })
  }
}

export const GET = createAccountResourceHandler(createAliceUTAClient())
