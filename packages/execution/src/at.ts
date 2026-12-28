// SPDX-License-Identifier: AGPL-3.0-only
/** 下标一定在范围内的取值；越界是我们的 bug，抛出来，别悄悄变成 undefined。 */
export function at<T>(values: ArrayLike<T>, index: number): T {
  const value = values[index]
  if (value === undefined) throw new RangeError(`index ${index} out of range ${values.length}`)
  return value
}

/** 自己拼的键 `甲<分隔>乙` 拆成两段；拆不出来就是 bug，抛出来。 */
export function splitPair(key: string, separator: string): [string, string] {
  const [first, second] = key.split(separator)
  if (first === undefined || second === undefined) throw new RangeError(`key is not a pair: ${JSON.stringify(key)}`)
  return [first, second]
}
