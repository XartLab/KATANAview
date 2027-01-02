// SPDX-License-Identifier: AGPL-3.0-only
/** 旧一页原样留个影子，退到远处虚掉；新页照常进场，不用等它，连着按也不排队。 */
export function leaveGhost(column: HTMLElement) {
  const page = column.querySelector<HTMLElement>('.kc-onb-page:not([data-ghost])')
  if (!page) return
  const ghost = page.cloneNode(true) as HTMLElement
  ghost.dataset.ghost = ''
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  for (const node of ghost.querySelectorAll('[id]')) node.removeAttribute('id')
  ghost.style.top = `${page.offsetTop - column.scrollTop}px`
  column.append(ghost)
  const fade = ghost.animate(
    [
      { opacity: 1, filter: 'blur(0)' },
      { opacity: 0, filter: 'blur(10px)', scale: '0.94' },
    ],
    {
      duration: 320,
      easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
    },
  )
  fade.onfinish = () => ghost.remove()
}
