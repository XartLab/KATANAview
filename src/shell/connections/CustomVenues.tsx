// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import {
  describeProblem,
  type CustomFailure,
  type CustomSourcesClient,
  type CustomVenue,
} from '../../connections/sources/custom-sources'
import { Button } from '../../ui/Button'
import { TextInput } from '../../ui/TextInput'

// 用户登记的场所（#2258 第 4 步）：配置里的 venue 可以写内置的场所，或在这里登记的；品种是「代码.场所」。
// 删场所时还有数据源在用就删不掉，服务回哪些源在用。
export function CustomVenues({ client }: { client: CustomSourcesClient }) {
  const { t } = useLingui()
  const [venues, setVenues] = useState<CustomVenue[] | null>(null)
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<CustomFailure | null>(null)

  useEffect(() => {
    let live = true
    void client.venues().then((result) => {
      if (live && result.ok) setVenues(result.value)
    })
    return () => {
      live = false
    }
  }, [client])

  const add = async () => {
    setBusy(true)
    setFailure(null)
    const result = await client.saveVenue({ code: code.trim(), name: name.trim() })
    setBusy(false)
    if (!result.ok) return setFailure(result)
    setVenues((current) => [...(current ?? []), result.value].sort((a, b) => a.code.localeCompare(b.code)))
    setCode('')
    setName('')
  }

  const remove = async (target: CustomVenue) => {
    setBusy(true)
    setFailure(null)
    const result = await client.removeVenue(target.code)
    setBusy(false)
    if (!result.ok) return setFailure(result)
    setVenues((current) => (current ?? []).filter((item) => item.code !== target.code))
  }

  return (
    <fieldset className="kc-custom-venues">
      <legend>{t`场所`}</legend>
      <p className="k-help">{t`配置里的 venue 写内置的场所，或在这里登记自己的（大写字母开头，3 到 16 位大写字母与数字）。`}</p>
      {venues !== null && venues.length > 0 && (
        <ul>
          {venues.map((venue) => (
            <li key={venue.code}>
              <b>{venue.code}</b> {venue.name}
              <Button size="sm" disabled={busy} onClick={() => void remove(venue)}>
                {t`删除 ${venue.code}`}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="kc-custom-venue-form">
        <label htmlFor="custom-venue-code">{t`场所代码`}</label>
        <TextInput
          id="custom-venue-code"
          size="sm"
          spellCheck={false}
          value={code}
          placeholder="MYEXCH"
          disabled={busy}
          onChange={(event) => setCode(event.target.value)}
        />
        <label htmlFor="custom-venue-name">{t`名字`}</label>
        <TextInput
          id="custom-venue-name"
          size="sm"
          value={name}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
        />
        <Button size="sm" disabled={busy || code.trim() === '' || name.trim() === ''} onClick={() => void add()}>
          {t`登记场所`}
        </Button>
      </div>
      {failure && (
        <p className="kc-okx-note is-error" role="alert">
          {failure.error === 'invalid_config' ? failure.problems.map(describeProblem).join(t`；`) : failure.message}
        </p>
      )}
    </fieldset>
  )
}
