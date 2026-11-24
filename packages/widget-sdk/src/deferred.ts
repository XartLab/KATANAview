// SPDX-License-Identifier: MIT

/** Promise.withResolvers 的等价物：应用的 tsconfig 目标库是 ES2022，没有它的类型。 */
export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}
