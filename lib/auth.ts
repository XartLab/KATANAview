import { betterAuth } from 'better-auth'
import { drizzleAdapter } from '@better-auth/drizzle-adapter'
import { toNextJsHandler } from 'better-auth/next-js'
import { db } from '@/lib/auth-db'

const secret = process.env.BETTER_AUTH_SECRET
if (!secret) {
  throw new Error('BETTER_AUTH_SECRET is required for authentication setup.')
}

export const auth = betterAuth({
  secret,
  basePath: '/api/auth',
  database: drizzleAdapter(db, {
    provider: 'sqlite',
    usePlural: false,
  }),
})

export const authHandlers = toNextJsHandler(auth)
