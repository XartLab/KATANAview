import { createAliceUTAClient, type AliceUTAClient } from '@/lib/alice-uta-client'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const noStore = { 'Cache-Control': 'no-store' }

function statusCode(status: 'LIVE' | 'UNAVAILABLE'): number {
  return status === 'LIVE' ? 200 : 503
}

export function createAccountReadHandler(client: AliceUTAClient) {
  return async function GET(): Promise<Response> {
    const result = await client.listAccounts()
    return Response.json(result, { status: statusCode(result.status), headers: noStore })
  }
}

export const GET = createAccountReadHandler(createAliceUTAClient())
