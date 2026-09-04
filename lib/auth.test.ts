import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('better-auth foundation', () => {
  const originalSecret = process.env.BETTER_AUTH_SECRET

  beforeEach(() => {
    process.env.BETTER_AUTH_SECRET = 'unit-test-secret-for-auth-layer-1234567890'
    vi.resetModules()
  })

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.BETTER_AUTH_SECRET
    } else {
      process.env.BETTER_AUTH_SECRET = originalSecret
    }
  })

  it('builds auth handlers backed by sqlite drizzle adapter', async () => {
    const mod = await import('./auth')
    expect(typeof mod.authHandlers.GET).toBe('function')
    expect(typeof mod.authHandlers.POST).toBe('function')
  })

  it('throws a clear error when secret is missing', async () => {
    const secret = process.env.BETTER_AUTH_SECRET
    try {
      delete process.env.BETTER_AUTH_SECRET
      vi.resetModules()
      await expect(() => import('./auth')).rejects.toThrow('BETTER_AUTH_SECRET is required for authentication setup')
    } finally {
      process.env.BETTER_AUTH_SECRET = secret
    }
  })
})
