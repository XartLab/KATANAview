import { betterAuth } from 'better-auth'
import { drizzleAdapter } from '@better-auth/drizzle-adapter'
import { toNextJsHandler } from 'better-auth/next-js'
import { db } from '@/lib/auth-db'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function getAuth() {
  const secret = process.env.BETTER_AUTH_SECRET
  if (!secret) throw new Error('BETTER_AUTH_SECRET is required for authentication setup.')
  return betterAuth({
    secret,
    basePath: '/api/auth',
    database: drizzleAdapter(db, { provider: 'sqlite', usePlural: false }),
  })
}

// Cache handlers so toNextJsHandler is only called once per cold start
let _handlers: ReturnType<typeof toNextJsHandler> | undefined
function handlers() {
  if (!_handlers) _handlers = toNextJsHandler(getAuth())
  return _handlers
}

export const GET = (req: Request) => handlers().GET(req)
export const POST = (req: Request) => handlers().POST(req)
export const PATCH = (req: Request) => handlers().PATCH(req)
export const PUT = (req: Request) => handlers().PUT(req)
export const DELETE = (req: Request) => handlers().DELETE(req)
