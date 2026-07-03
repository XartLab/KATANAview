import type * as React from 'react'

type MdBaseProps = React.DetailedHTMLProps<
  React.HTMLAttributes<HTMLElement>,
  HTMLElement
> & {
  class?: string
  slot?: string
  onclick?: (e: Event) => void
  onchange?: (e: Event) => void
  oninput?: (e: Event) => void
  onkeydown?: (e: KeyboardEvent) => void
  onfocus?: (e: FocusEvent) => void
  onblur?: (e: FocusEvent) => void
}

declare global {
  namespace React {
    namespace JSX {
      interface IntrinsicElements {
        'md-icon': MdBaseProps
        'md-icon-button': MdBaseProps & {
          disabled?: boolean
          toggle?: boolean
          selected?: boolean
        }
        'md-text-button': MdBaseProps & { disabled?: boolean }
        'md-filled-button': MdBaseProps & { disabled?: boolean }
        'md-filled-tonal-button': MdBaseProps & { disabled?: boolean }
        'md-outlined-button': MdBaseProps & { disabled?: boolean }
        'md-outlined-text-field': MdBaseProps & {
          label?: string
          value?: string
          placeholder?: string
          type?: string
          rows?: number
          required?: boolean
          disabled?: boolean
          error?: boolean
          'error-text'?: string
          'supporting-text'?: string
          'prefix-text'?: string
          'suffix-text'?: string
          'no-asterisk'?: boolean
        }
        'md-tabs': MdBaseProps & { 'active-tab-index'?: number }
        'md-primary-tab': MdBaseProps & { 'inline-icon'?: boolean }
        'md-secondary-tab': MdBaseProps
        'md-divider': MdBaseProps & {
          inset?: boolean
          'inset-start'?: boolean
          'inset-end'?: boolean
        }
        'md-list': MdBaseProps
        'md-list-item': MdBaseProps & {
          type?: 'text' | 'button' | 'link'
          href?: string
          disabled?: boolean
        }
        'md-elevated-card': MdBaseProps
        'md-filled-card': MdBaseProps
        'md-outlined-card': MdBaseProps
        'md-elevation': MdBaseProps
        'md-ripple': MdBaseProps
        'md-linear-progress': MdBaseProps & {
          indeterminate?: boolean
          value?: number
        }
        'md-menu': MdBaseProps & {
          anchor?: string
          open?: boolean
          positioning?: 'absolute' | 'fixed' | 'document' | 'popover'
          'menu-corner'?: string
          'anchor-corner'?: string
          quick?: boolean
          onclosed?: (e: Event) => void
          onopened?: (e: Event) => void
        }
        'md-menu-item': MdBaseProps & {
          disabled?: boolean
          selected?: boolean
          type?: string
        }
        'md-assist-chip': MdBaseProps & { label?: string; disabled?: boolean }
        'md-suggestion-chip': MdBaseProps & {
          label?: string
          disabled?: boolean
        }
      }
    }
  }
}

export {}
