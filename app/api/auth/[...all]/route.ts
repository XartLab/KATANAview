import { authHandlers } from '@/lib/auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const { GET, POST, PATCH, PUT, DELETE } = authHandlers
