export class VerbPreconditionError extends Error {
  constructor(readonly verb: string, readonly reason: string) {
    super(`Precondition failed: ${verb}: ${reason}`)
    this.name = 'VerbPreconditionError'
  }
}

export function precondition(condition: unknown, verb: string, reason: string): asserts condition {
  if (!condition) throw new VerbPreconditionError(verb, reason)
}
