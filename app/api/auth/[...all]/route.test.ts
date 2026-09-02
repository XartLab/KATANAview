import { expect, it } from 'vitest'

it('auth route handlers are callable and return non-server-failure', async () => {
  process.env.BETTER_AUTH_SECRET = 'unit-test-secret-for-auth-layer-1234567890'

  const route = await import('./route')
  const response = await route.GET(new Request('http://localhost/api/auth/session'))

  expect(response.status).toBeGreaterThanOrEqual(200)
  expect(response.status).toBeLessThan(500)
})
