// SPDX-License-Identifier: AGPL-3.0-only

/** 常见服务商密钥的开头。 */
const KEY_PREFIX =
  /(^|[^A-Za-z0-9])sk-|^(sk|pk|rk)_(live|test|proj)|^gh[pousr]_|^github_pat_|^AIza|^AKIA|^eyJ|^xox[abp]-/

/** 像密钥本身：常见前缀，或连着 20 个以上字母数字混排（变量名靠下划线分词，不会这样）。 */
export function looksLikeSecret(value: string): boolean {
  const text = value.trim()
  return (
    KEY_PREFIX.test(text) ||
    text.split(/[^A-Za-z0-9]+/).some((part) => part.length >= 20 && /\d/.test(part) && /[A-Za-z]/.test(part))
  )
}

const SECRET_PARAM =
  /(apikey|accesskey|secret|token|passw(or)?d|pwd|passphrase|credential|signature)$|^(key|sig|auth|authorization|session|sessionid)$/

/** 网址的查询与 # 后面带没带密钥：按参数名认，再看值像不像密钥。 */
export function urlCarriesSecret(url: string): boolean {
  return url
    .split(/[?#&;]/)
    .slice(1)
    .some((pair) => {
      const [name = '', ...rest] = pair.split('=')
      return (
        rest.length > 0 &&
        (SECRET_PARAM.test(name.toLowerCase().replace(/[-_]/g, '')) || looksLikeSecret(rest.join('=')))
      )
    })
}
