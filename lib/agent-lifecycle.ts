export type LifecycleRecoveryOptions = {
  maxAttempts?: number
  shouldRetry?: (error: unknown, attempt: number) => boolean
}

export type LifecycleResult<T> = {
  value: T
  attempts: number
}

const defaultShouldRetry = (error: unknown): boolean => {
  const cause = error as { cause_kind?: unknown }
  return cause.cause_kind === 'network' || cause.cause_kind === 'timeout'
}

/** Bounded recovery for transient provider failures; never retries arbitrary errors. */
export async function runWithLifecycleRecovery<T>(
  operation: () => Promise<T>,
  options: LifecycleRecoveryOptions = {},
): Promise<LifecycleResult<T>> {
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? 2))
  const shouldRetry = options.shouldRetry ?? defaultShouldRetry
  let attempt = 0
  while (attempt < maxAttempts) {
    attempt += 1
    try {
      return { value: await operation(), attempts: attempt }
    } catch (error) {
      if (attempt >= maxAttempts || !shouldRetry(error, attempt)) throw error
    }
  }
  throw new Error('lifecycle recovery exhausted')
}
