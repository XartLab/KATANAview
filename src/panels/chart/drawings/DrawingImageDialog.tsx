// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT）src/window/drawings/ImageDialog.tsx 与 overlay/image.tsx，取自 28b5ede（2026-10-22）
// 改写成 React：图片工具拿起时开的对话框，一块能点能拖进文件的区域（JPG、PNG、WEBP，2MB 以内）、透明度滑块、取消 / 确定；
// 没选图就确定显示「请先选一张图片」。OpenTrader 点对话框外面是确认并关闭，这里照我们的对话框走（点外面、Esc 都是取消）。
// 外观用 src/ui 的件与 token。
import { Skeleton } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useRef, useState, type DragEvent } from 'react'
import { Button } from '../../../ui/Button'
import { ConsoleDialog } from '../../../ui/ConsoleDialog'
import { Slider } from '../../../ui/Slider'
import { pickPicture, type Picture } from './drawing-images'

export type ImageChoice = { name: string; width: number; height: number; transparency: number }

export function DrawingImageDialog({
  budget,
  onConfirm,
  onClose,
}: {
  /** 选图的那一刻存档里还装得下多少字符的图片（data URL）。 */
  budget: () => number
  onConfirm: (choice: ImageChoice) => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const input = useRef<HTMLInputElement>(null)
  const [picked, setPicked] = useState<Picture | null>(null)
  const [transparency, setTransparency] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)

  const take = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setBusy(true)
    try {
      setPicked(await pickPicture(file, budget()))
    } catch (problem) {
      setPicked(null)
      setError(problem instanceof Error ? problem.message : String(problem))
    } finally {
      setBusy(false)
    }
  }
  const submit = () => {
    if (!picked) return setError(t`请先选一张图片`)
    onConfirm({ name: picked.name, width: picked.width, height: picked.height, transparency })
    onClose()
  }
  const drop = (event: DragEvent) => {
    event.preventDefault()
    setOver(false)
    void take(event.dataTransfer.files[0])
  }

  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`图片`}
      plain
      description={t`选一张图片放到图中央。`}
      width={380}
      footer={
        <>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" onClick={submit}>{t`确定`}</Button>
        </>
      }
    >
      <div className="k-dlg-body kc-image-dialog">
        <button
          type="button"
          className={`kc-image-drop${over ? ' is-over' : ''}`}
          onClick={() => input.current?.click()}
          onDragOver={(event) => {
            event.preventDefault()
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={drop}
        >
          {picked ? (
            <img className="kc-image-preview" src={picked.url} alt={t`已选的图片`} />
          ) : (
            <span className="kc-image-hint">
              <strong>{busy ? <Skeleton shape="inline" label={t`正在读取…`} /> : t`选择图片`}</strong>
              <span>{t`JPG、PNG 或 WEBP，2MB 以内`}</span>
              <span>{t`也可以把文件拖到这里`}</span>
            </span>
          )}
        </button>
        <input
          ref={input}
          className="kc-visually-hidden"
          type="file"
          tabIndex={-1}
          aria-label={t`图片文件`}
          accept="image/png,image/jpeg,image/webp"
          onChange={(event) => {
            void take(event.currentTarget.files?.[0])
            event.currentTarget.value = ''
          }}
        />
        <div className="kc-image-opacity">
          <span className="k-label">{t`透明度`}</span>
          <Slider value={transparency} min={0} max={100} onValue={setTransparency} label={t`透明度`} />
        </div>
        <p className={`kc-goto-message${error ? ' is-bad' : ''}`} role="alert">
          {error ?? ''}
        </p>
      </div>
    </ConsoleDialog>
  )
}
