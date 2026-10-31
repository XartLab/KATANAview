// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/style-tab.tsx 的 styleRow 改写，取自 28b5ede（2026-10-22）。
// 样式页的一行：按 STYLE_ROWS 里的 id 画（"id:标题" 的 id 带标题）。行为与默认值照抄；
// 大块的（档位表、仓位、VWAP、幽灵行情、预测、斐波那契标签、区间）各在自己的文件里；颜色、线宽、线型、线端都用 #1054 的件。
// 改动：1. 英文标题和选项名（kind-config 里的）在 settings-labels.ts 翻成中文；2. 图片行只有「透明度」——换图的对话框是 #1038 的，那一票合进来再接。

import {
  defaultStyleFor,
  ELLIOTT_DEFAULT_DEGREE,
  ELLIOTT_DEGREE_NAMES,
  FIB_TREND_LINE_DEFAULT,
  FIB_WEDGE_TREND_LINE_DEFAULT,
  REGRESSION_LINE_DEFAULTS,
  TREND_FIB_TIME_TREND_DEFAULT,
  type Drawing,
  type DrawingStyle,
  type LineStyle,
  type RegressionLine,
} from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { Fragment } from 'react'
import { LineEndSelect } from '../LineEndSelect'
import { BackgroundRow } from './BackgroundRow'
import { CheckRow } from './CheckRow'
import { ColorButton } from './ColorButton'
import { ColorLineButton } from './ColorLineButton'
import { backgroundWithOpacity, splitOpacity } from './color-opacity'
import { Dropdown } from './Dropdown'
import { FibLabelRows } from './FibLabelRows'
import { FontStyleToggles } from './FontStyleToggles'
import { ForecastRows } from './ForecastRows'
import { GannBoxStyleRows } from './GannBoxStyleRows'
import { GannStyleRows } from './GannStyleRows'
import { GhostFeedRows } from './GhostFeedRows'
import {
  BAR_PATTERN_MODE_LABELS,
  BAR_PATTERN_MODE_VALUES,
  capitalize,
  EXTEND_KINDS,
  EXTEND_TITLES,
  FONT_SIZES,
  HIGHLIGHTER_PX,
  LEVEL_KIND_DEFAULTS,
  LEVELS_LINE_KINDS,
  PITCHFORK_STYLES,
  sizeOptions,
  STAT_FIELDS,
  STATS_POSITIONS,
} from './kind-config'
import { LevelGridRows } from './LevelGridRows'
import { LineGlyphSelect } from './LineGlyphSelect'
import { PositionStyleRows } from './PositionStyleRows'
import { RangeStyleRows } from './RangeStyleRows'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'
import { useAlignOptions, useLabel } from './settings-labels'
import { SpeedFanStyleRows } from './SpeedFanStyleRows'
import { StatsSelect } from './StatsSelect'
import { TransparencyControl } from './TransparencyControl'
import { VolumeProfileStyleRows } from './VolumeProfileStyleRows'
import { VwapBandRows } from './VwapBandRows'

const fontSizeOptions = (value: number | undefined, fallback: number) =>
  sizeOptions(FONT_SIZES, String(value ?? fallback))

export function StyleRow({ id }: { id: string }) {
  const { t } = useLingui()
  const label = useLabel()
  const { horz, vert } = useAlignOptions()
  const { drawing, kind, patchStyle, onUpdate } = useSettings()
  const st = drawing.style
  const [key, title = ''] = id.split(':')
  const name = label(title)
  const extendValue = (): 'none' | 'left' | 'right' | 'both' => {
    if (st.extendLeft && st.extendRight) return 'both'
    if (st.extendLeft) return 'left'
    if (st.extendRight) return 'right'
    return 'none'
  }
  const horzOf = (value: string) => value.toLowerCase() as 'left' | 'center' | 'right'

  const lineRow = (rowName: string, ends: boolean, noStyle = false) => (
    <SettingsRow label={rowName}>
      <ColorLineButton
        label={t`${rowName} 的线`}
        color={st.color}
        width={st.width}
        lineStyle={noStyle ? undefined : st.lineStyle}
        onColor={(color) => patchStyle({ color })}
        onWidth={(width) => patchStyle({ width })}
        onLineStyle={noStyle ? undefined : (lineStyle) => patchStyle({ lineStyle })}
      />
      {ends && (
        <>
          <LineEndSelect side="left" value={st.leftEnd === 1 ? 1 : 0} onChange={(leftEnd) => patchStyle({ leftEnd })} />
          <LineEndSelect
            side="right"
            value={(st.rightEnd ?? defaultStyleFor(drawing.kind).rightEnd ?? 0) === 1 ? 1 : 0}
            onChange={(rightEnd) => patchStyle({ rightEnd })}
          />
        </>
      )}
    </SettingsRow>
  )
  // 延长：两项多选（每种工具的名字不一样），一项都没选写「不延长」。
  const extendRow = (
    <SettingsRow label={t`延长`}>
      <StatsSelect
        label={t`延长`}
        emptyLabel={t`不延长`}
        fields={(() => {
          const [left, right] = EXTEND_TITLES[kind] ?? ['Extend left line', 'Extend right line']
          return [
            ['extendLeft', label(left)],
            ['extendRight', label(right)],
          ] as const
        })()}
        isOn={(field) =>
          field === 'extendLeft'
            ? extendValue() === 'left' || extendValue() === 'both'
            : extendValue() === 'right' || extendValue() === 'both'
        }
        onToggle={(field, on) => patchStyle({ [field]: on } as Partial<DrawingStyle>)}
      />
    </SettingsRow>
  )
  const textFormat = (
    rowName: string,
    colorKey: 'textColor' | 'priceLabelTextColor',
    sizeKey: 'fontSize' | 'priceLabelFontSize',
    boldKey: 'bold' | 'priceLabelBold' | null,
    italicKey: 'italic' | 'priceLabelItalic' | null,
    fallbackColor: string,
    fallbackSize: number,
  ) => (
    <SettingsRow label={rowName}>
      <ColorButton
        label={t`${rowName} 的颜色`}
        color={st[colorKey] ?? fallbackColor}
        onColor={(color) => patchStyle({ [colorKey]: color })}
      />
      <Dropdown
        label={t`${rowName} 的字号`}
        width={80}
        value={String(st[sizeKey] ?? fallbackSize)}
        options={fontSizeOptions(st[sizeKey], fallbackSize)}
        onChange={(size) => patchStyle({ [sizeKey]: Number(size) })}
      />
      {boldKey && italicKey && (
        <FontStyleToggles
          bold={!!st[boldKey]}
          italic={!!st[italicKey]}
          onBold={(on) => patchStyle({ [boldKey]: on })}
          onItalic={(on) => patchStyle({ [italicKey]: on })}
        />
      )}
    </SettingsRow>
  )
  /** 只有颜色、字号的「文字」类一行。 */
  const textSize = (rowName: string, sizeFallback: number, colorFallback = '#ffffff') => (
    <SettingsRow label={rowName}>
      <ColorButton
        label={t`${rowName} 的颜色`}
        color={st.textColor ?? colorFallback}
        onColor={(textColor) => patchStyle({ textColor })}
      />
      <Dropdown
        label={t`${rowName} 的字号`}
        width={80}
        value={String(st.fontSize ?? sizeFallback)}
        options={fontSizeOptions(st.fontSize, sizeFallback)}
        onChange={(size) => patchStyle({ fontSize: Number(size) })}
      />
    </SettingsRow>
  )
  /** 带勾的线（回归线、斐波那契趋势线、矩形中线）。 */
  const checkedLine = (rowName: string, line: RegressionLine, patchLine: (change: Partial<RegressionLine>) => void) => (
    <CheckRow checked={line.visible} onChange={(visible) => patchLine({ visible })} label={rowName}>
      <ColorLineButton
        label={t`${rowName} 的线`}
        color={line.color}
        width={line.width}
        lineStyle={line.style}
        onColor={(color) => patchLine({ color })}
        onWidth={(width) => patchLine({ width })}
        onLineStyle={(style) => patchLine({ style })}
      />
    </CheckRow>
  )
  const colorOf = (value: unknown, fallback: string) => (typeof value === 'string' ? value : fallback)
  /** 背景色格：颜色的不透明度就是 100 − transparency。 */
  const backgroundSwatch = (
    rowName: string,
    colorKey: keyof DrawingStyle,
    fallback: string,
    transparencyFallback: number,
  ) => (
    <ColorButton
      label={rowName}
      color={backgroundWithOpacity(colorOf(st[colorKey], fallback), st.transparency ?? transparencyFallback)}
      onColor={(color) => {
        const { hex, transparency } = splitOpacity(color)
        patchStyle({ [colorKey]: hex, transparency } as Partial<DrawingStyle>)
      }}
    />
  )

  switch (key) {
    case 'line':
      return lineRow(name, false)
    case 'line+ends':
      return lineRow(name, true)
    case 'line+endsNoStyle':
      return lineRow(name, true, true)
    case 'forecastColors':
      return <ForecastRows />
    // 图形形态的「标签」：文字颜色、字号、粗体、斜体。
    case 'patternLabel':
      return textFormat(t`标签`, 'textColor', 'fontSize', 'bold', 'italic', '#ffffff', 12)
    case 'lineNoStyle':
      return lineRow(name, false, true)
    // 只有颜色的行（箭头、旗、图标、图钉、荧光笔的线…）：颜色面板里的不透明度就是颜色的一部分。
    case 'color':
      return (
        <SettingsRow label={name}>
          <ColorButton label={name} color={st.color} onColor={(color) => patchStyle({ color })} />
        </SettingsRow>
      )
    // 荧光笔粗细（出厂 20px）。
    case 'thickness':
      return (
        <SettingsRow label={t`粗细`}>
          <Dropdown
            label={t`粗细`}
            width={96}
            value={`${st.width}px`}
            options={sizeOptions(HIGHLIGHTER_PX, `${st.width}px`)}
            onChange={(value) => patchStyle({ width: Number.parseInt(value, 10) })}
          />
        </SettingsRow>
      )
    case 'extend':
      return extendRow
    case 'middlePoint':
      return (
        <CheckRow
          checked={!!st.showMiddlePoint}
          onChange={(showMiddlePoint) => patchStyle({ showMiddlePoint })}
          label={t`中点`}
        />
      )
    case 'priceLabel':
      return (
        <CheckRow
          checked={!!st.showPriceLabels}
          onChange={(showPriceLabels) => patchStyle({ showPriceLabels })}
          label={name}
        />
      )
    case 'timeLabel':
      return <CheckRow checked={!!st.showTime} onChange={(showTime) => patchStyle({ showTime })} label={t`时间标签`} />
    case 'vpStyle':
      return <VolumeProfileStyleRows />
    // 垂直线「延长」（出厂开）：线穿过图上所有窗格。
    case 'vlineExtend':
      return (
        <CheckRow
          checked={st.extendLine !== false}
          onChange={(extendLine) => patchStyle({ extendLine })}
          label={t`延长`}
        />
      )
    // 艾略特「波浪」：勾（出厂开，关了只剩标签）加波浪线宽（出厂 2）。
    case 'wave':
      return (
        <CheckRow checked={st.showWave !== false} onChange={(showWave) => patchStyle({ showWave })} label={t`波浪`}>
          <LineGlyphSelect kind="width" value={st.width} onChange={(width) => patchStyle({ width })} />
        </CheckRow>
      )
    case 'stats':
      return (
        <>
          <div className="k-label kc-ds-section">{t`信息`}</div>
          <SettingsRow label={t`统计`}>
            <StatsSelect
              label={t`统计`}
              emptyLabel={t`隐藏`}
              // 趋势角：只有价格和 K 线数的统计。
              fields={(kind === 'trend-angle' ? STAT_FIELDS.slice(0, 4) : STAT_FIELDS).map(
                ([field, english]) => [field, label(english)] as const,
              )}
              isOn={(field) => !!st[field as keyof DrawingStyle]}
              onToggle={(field, on) => patchStyle({ [field]: on } as Partial<DrawingStyle>)}
            />
          </SettingsRow>
          <SettingsRow label={t`统计位置`}>
            <Dropdown
              label={t`统计位置`}
              width={200}
              value={STATS_POSITIONS[st.statsPosition ?? (kind === 'info-line' ? 1 : 2)]}
              options={STATS_POSITIONS.map((position) => [position, label(position)] as const)}
              onChange={(position) => {
                const index = STATS_POSITIONS.indexOf(position as (typeof STATS_POSITIONS)[number])
                if (index >= 0) patchStyle({ statsPosition: index as 0 | 1 | 2 | 3 })
              }}
            />
          </SettingsRow>
          <CheckRow
            checked={!!st.showStats}
            onChange={(showStats) => patchStyle({ showStats })}
            label={t`始终显示统计`}
          />
        </>
      )
    case 'background':
      return <BackgroundRow style={st} patchStyle={patchStyle} />
    case 'rectMiddleLine': {
      const middle = st.rectMiddleLine ?? { visible: false, color: st.color, width: 1, style: 'dashed' as LineStyle }
      return checkedLine(t`中线`, middle, (change) => patchStyle({ rectMiddleLine: { ...middle, ...change } }))
    }
    case 'degree':
      return (
        <SettingsRow label={t`级别`}>
          <Dropdown
            label={t`级别`}
            width={160}
            value={ELLIOTT_DEGREE_NAMES[st.elliottDegree ?? ELLIOTT_DEFAULT_DEGREE]}
            options={ELLIOTT_DEGREE_NAMES.map((degree) => [degree, label(degree)] as const)}
            onChange={(degree) => {
              const index = ELLIOTT_DEGREE_NAMES.indexOf(degree as (typeof ELLIOTT_DEGREE_NAMES)[number])
              if (index >= 0) patchStyle({ elliottDegree: index })
            }}
          />
        </SettingsRow>
      )
    case 'vwapBands':
      return <VwapBandRows />
    case 'speedFan':
      return <SpeedFanStyleRows />
    case 'gannBox':
      return <GannBoxStyleRows />
    case 'fibTrendLine': {
      const line =
        st.fibTrendLine ??
        (kind === 'trend-based-fib-time'
          ? TREND_FIB_TIME_TREND_DEFAULT
          : kind === 'fib-wedge'
            ? FIB_WEDGE_TREND_LINE_DEFAULT
            : FIB_TREND_LINE_DEFAULT)
      return checkedLine(t`趋势线`, line, (change) => patchStyle({ fibTrendLine: { ...line, ...change } }))
    }
    case 'gannSquare':
      return <GannStyleRows />
    // 表格：背景、边框、文字（颜色加字号）、文字对齐（出厂左）。
    case 'table':
      return (
        <>
          <SettingsRow label={t`背景`}>
            <ColorButton
              label={t`背景颜色`}
              color={st.backgroundColor ?? '#0f0f0f'}
              onColor={(backgroundColor) => patchStyle({ backgroundColor })}
            />
          </SettingsRow>
          <SettingsRow label={t`边框`}>
            <ColorButton label={t`边框颜色`} color={st.color} onColor={(color) => patchStyle({ color })} />
          </SettingsRow>
          {textSize(t`文字`, 14, '#dbdbdb')}
          <SettingsRow label={t`文字对齐`}>
            <Dropdown
              label={t`文字对齐`}
              value={capitalize(st.horzLabelsAlign ?? 'left')}
              options={horz}
              onChange={(value) => patchStyle({ horzLabelsAlign: horzOf(value) })}
            />
          </SettingsRow>
        </>
      )
    // 图片：透明度。换图的对话框是 #1038 的，合进来再加「图片」一行。
    case 'image':
      return (
        <SettingsRow label={t`透明度`}>
          <TransparencyControl
            label={t`透明度`}
            value={st.transparency ?? 0}
            onChange={(transparency) => patchStyle({ transparency })}
          />
        </SettingsRow>
      )
    // 扇形（投影）：背景是两个渐变色（共用一个透明度），边框是颜色加线宽。
    case 'sector':
      return (
        <>
          <SettingsRow label={t`背景`}>
            {backgroundSwatch(t`背景颜色 1`, 'sectorColor1', '#2962ff', 80)}
            {backgroundSwatch(t`背景颜色 2`, 'sectorColor2', '#9c27b0', 80)}
          </SettingsRow>
          {lineRow(t`边框`, false, true)}
        </>
      )
    case 'levels':
      return (
        <LevelGridRows
          kind={kind}
          style={st}
          defaults={LEVEL_KIND_DEFAULTS[kind]}
          patchStyle={patchStyle}
          extendRow={LEVELS_LINE_KINDS.has(kind) && EXTEND_KINDS.has(kind) ? extendRow : undefined}
        />
      )
    case 'reverse':
      return <CheckRow checked={!!st.reverse} onChange={(reverse) => patchStyle({ reverse })} label={t`反向`} />
    // 斐波那契通道的标签行：价格、档位（值 / 百分比）、标签（水平加垂直）、字号。
    case 'fibChannelLabels':
      return <FibLabelRows withText={false} />
    case 'fibLabels':
      return <FibLabelRows withText />
    case 'showCoeffs':
      return (
        <CheckRow
          checked={st.showCoeffs !== false}
          onChange={(showCoeffs) => patchStyle({ showCoeffs })}
          label={t`档位`}
        />
      )
    case 'coeffsAsPercents':
      return (
        <CheckRow
          checked={!!st.fibLevelsAsPercents}
          onChange={(fibLevelsAsPercents) => patchStyle({ fibLevelsAsPercents })}
          label={t`系数写成百分比`}
        />
      )
    case 'fullCircles':
      return (
        <CheckRow checked={!!st.fullCircles} onChange={(fullCircles) => patchStyle({ fullCircles })} label={t`整圆`} />
      )
    case 'counterclockwise':
      return (
        <CheckRow
          checked={!!st.counterclockwise}
          onChange={(counterclockwise) => patchStyle({ counterclockwise })}
          label={t`逆时针`}
        />
      )
    // 江恩扇「标签」（出厂开）。
    case 'labels':
      return (
        <CheckRow
          checked={st.showLabels !== false}
          onChange={(showLabels) => patchStyle({ showLabels })}
          label={t`标签`}
        />
      )
    // 叉子线「延长线」：线也往回延。
    case 'pitchforkExtend':
      return (
        <CheckRow
          checked={!!st.extendLines}
          onChange={(extendLines) => patchStyle({ extendLines })}
          label={t`延长线`}
        />
      )
    // 叉子线「样式」：原始 / Schiff / 改良 Schiff / 内部（界面上是一个工具，OpenTrader 在四个叉子线种类之间切）。
    case 'pitchforkStyle':
      return (
        <SettingsRow label={t`样式`}>
          <Dropdown
            label={t`干草叉样式`}
            width={160}
            value={kind}
            options={PITCHFORK_STYLES.map(
              ([pitchforkKind, english]) => [pitchforkKind, label(`pitchfork:${english}`)] as const,
            )}
            onChange={(next) => {
              if (next !== kind) onUpdate({ ...drawing, kind: next } as Drawing)
            }}
          />
        </SettingsRow>
      )
    // 对数坐标：档位价格在 ln(价格) 空间里算，只在对数价格轴上有用。
    case 'fibLog':
      return (
        <CheckRow
          checked={!!st.fibLevelsBasedOnLogScale}
          onChange={(fibLevelsBasedOnLogScale) => patchStyle({ fibLevelsBasedOnLogScale })}
          label={t`斐波那契档位按对数坐标算`}
        />
      )
    // 回归趋势：基线 / 上轨 / 下轨（勾加线）。
    case 'regressionLines':
      return (
        <>
          {(
            [
              ['base', t`基线`],
              ['up', t`上轨`],
              ['down', t`下轨`],
            ] as const
          ).map(([lineKey, lineName]) => {
            const all = st.regressionLines ?? REGRESSION_LINE_DEFAULTS
            return (
              <Fragment key={lineKey}>
                {checkedLine(lineName, all[lineKey], (change) =>
                  patchStyle({ regressionLines: { ...all, [lineKey]: { ...all[lineKey], ...change } } }),
                )}
              </Fragment>
            )
          })}
        </>
      )
    case 'regressionExtend':
      return (
        <CheckRow
          checked={!!st.extendRight}
          onChange={(extendRight) => patchStyle({ extendRight })}
          label={t`延长线`}
        />
      )
    case 'pearsons':
      return (
        <CheckRow
          checked={st.showPearsons !== false}
          onChange={(showPearsons) => patchStyle({ showPearsons })}
          label={t`皮尔逊 R`}
        />
      )
    // K 线形态：模式、镜像、翻转。
    case 'barPattern':
      return (
        <>
          <SettingsRow label={t`模式`}>
            <Dropdown
              label={t`模式`}
              width={160}
              value={st.patternMode ?? 'bars'}
              options={BAR_PATTERN_MODE_VALUES.map((mode, i) => [mode, label(BAR_PATTERN_MODE_LABELS[i])] as const)}
              onChange={(mode) => {
                const found = BAR_PATTERN_MODE_VALUES.find((value) => value === mode)
                if (found) patchStyle({ patternMode: found })
              }}
            />
          </SettingsRow>
          <CheckRow checked={!!st.mirrored} onChange={(mirrored) => patchStyle({ mirrored })} label={t`镜像`} />
          <CheckRow checked={!!st.flipped} onChange={(flipped) => patchStyle({ flipped })} label={t`翻转`} />
        </>
      )
    case 'ghostFeed':
      return <GhostFeedRows />
    // 时间周期线 / 趋势斐波那契时间的「标签」：勾加水平加垂直（不反：存 top 就是「上」）。
    case 'ftzLabels':
      return (
        <CheckRow
          checked={st.showLabels !== false}
          onChange={(showLabels) => patchStyle({ showLabels })}
          label={t`标签`}
        >
          <Dropdown
            label={t`标签的水平对齐`}
            value={capitalize(st.horzLabelsAlign ?? 'right')}
            options={horz}
            onChange={(value) => patchStyle({ horzLabelsAlign: horzOf(value) })}
          />
          <Dropdown
            label={t`标签的垂直对齐`}
            value={capitalize(st.vertLabelsAlign ?? 'bottom')}
            options={vert}
            onChange={(value) => patchStyle({ vertLabelsAlign: value.toLowerCase() as 'top' | 'middle' | 'bottom' })}
          />
        </CheckRow>
      )
    // 价格注释：标签文字（颜色、字号、粗体、斜体）、标签背景、标签边框、线颜色。
    case 'priceNote':
      return (
        <>
          {textFormat(
            t`标签文字`,
            'priceLabelTextColor',
            'priceLabelFontSize',
            'priceLabelBold',
            'priceLabelItalic',
            '#ffffff',
            12,
          )}
          <SettingsRow label={t`标签背景`}>
            <ColorButton
              label={t`标签背景颜色`}
              color={st.priceLabelBackgroundColor ?? '#2962ff'}
              onColor={(priceLabelBackgroundColor) => patchStyle({ priceLabelBackgroundColor })}
            />
          </SettingsRow>
          <SettingsRow label={t`标签边框`}>
            <ColorButton
              label={t`标签边框颜色`}
              color={st.priceLabelBorderColor ?? '#2962ff'}
              onColor={(priceLabelBorderColor) => patchStyle({ priceLabelBorderColor })}
            />
          </SettingsRow>
          <SettingsRow label={t`线颜色`}>
            <ColorButton label={t`线颜色`} color={st.color} onColor={(color) => patchStyle({ color })} />
          </SettingsRow>
        </>
      )
    case 'position':
      return <PositionStyleRows />
    // 平顶 / 平底、不相交通道的「价格」：勾加文字（颜色、字号、粗体、斜体）。
    case 'channelPrices':
      return (
        <CheckRow checked={!!st.showPrices} onChange={(showPrices) => patchStyle({ showPrices })} label={t`价格`}>
          <ColorButton
            label={t`价格的颜色`}
            color={st.priceLabelTextColor ?? st.color}
            onColor={(priceLabelTextColor) => patchStyle({ priceLabelTextColor })}
          />
          <Dropdown
            label={t`价格的字号`}
            width={80}
            value={String(st.priceLabelFontSize ?? 12)}
            options={fontSizeOptions(st.priceLabelFontSize, 12)}
            onChange={(size) => patchStyle({ priceLabelFontSize: Number(size) })}
          />
          <FontStyleToggles
            bold={!!st.priceLabelBold}
            italic={!!st.priceLabelItalic}
            onBold={(priceLabelBold) => patchStyle({ priceLabelBold })}
            onItalic={(priceLabelItalic) => patchStyle({ priceLabelItalic })}
          />
        </CheckRow>
      )
    case 'rangeExtend':
    case 'rangeStats':
    case 'rangeLabel':
    case 'rangeBorder':
      return <RangeStyleRows row={key} />
    // 路标：勾「表情图钉」加底板颜色。
    case 'emojiPin':
      return (
        <CheckRow checked={!!st.showImage} onChange={(showImage) => patchStyle({ showImage })} label={t`表情图钉`}>
          <ColorButton
            label={t`底板颜色`}
            color={st.plateColor ?? '#2962ff'}
            onColor={(plateColor) => patchStyle({ plateColor })}
          />
        </CheckRow>
      )
    // 便签：标签背景（勾加颜色）、标签边框（勾加颜色）、线颜色。
    case 'noteLabel':
      return (
        <>
          <CheckRow
            checked={st.fillBackground !== false}
            onChange={(fillBackground) => patchStyle({ fillBackground })}
            label={t`标签背景`}
          >
            <ColorButton
              label={t`标签背景颜色`}
              color={st.backgroundColor ?? '#2e2e2e'}
              onColor={(backgroundColor) => patchStyle({ backgroundColor })}
            />
          </CheckRow>
          <CheckRow checked={!!st.drawBorder} onChange={(drawBorder) => patchStyle({ drawBorder })} label={t`标签边框`}>
            <ColorButton
              label={t`标签边框颜色`}
              color={st.borderColor ?? '#4a4a4a'}
              onColor={(borderColor) => patchStyle({ borderColor })}
            />
          </CheckRow>
          <SettingsRow label={t`线颜色`}>
            <ColorButton label={t`线颜色`} color={st.color} onColor={(color) => patchStyle({ color })} />
          </SettingsRow>
        </>
      )
    // 价格标签：文字（颜色加字号）、背景（颜色的不透明度 = transparency）、边框。
    case 'priceLabelTool':
      return (
        <>
          {textSize(t`文字`, 14)}
          <SettingsRow label={t`背景`}>{backgroundSwatch(t`背景颜色`, 'backgroundColor', st.color, 0)}</SettingsRow>
          <SettingsRow label={t`边框`}>
            <ColorButton
              label={t`边框颜色`}
              color={st.borderColor ?? st.color}
              onColor={(borderColor) => patchStyle({ borderColor })}
            />
          </SettingsRow>
        </>
      )
    default:
      return null
  }
}
