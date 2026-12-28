// SPDX-License-Identifier: AGPL-3.0-only

// 只认名字写明了是密钥的参数：按值长得像不像去猜，会把交易时段、报告编号这类正常页面挡掉。
const SECRET_PARAM =
  /^(apikey|apisecret|accesskey|secretkey|clientsecret|secret|token|accesstoken|refreshtoken|authtoken|password|passwd|pwd|passphrase|signature)$/

/** 网址里带没带密钥：user:pass@，或查询与 # 后面写明的密钥参数。 */
export function urlCarriesSecret(url: string): boolean {
  if (/^[^/?#]*\/\/[^/?#]*@/.test(url)) return true
  return url
    .split(/[?#&;]/)
    .slice(1)
    .some((pair) => {
      const [name = '', ...rest] = pair.split('=')
      return rest.join('=') !== '' && SECRET_PARAM.test(name.toLowerCase().replace(/[-_]/g, ''))
    })
}
