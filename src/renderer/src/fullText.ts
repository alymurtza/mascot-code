/** Text cut short with "…" shows in full on hover: names, paths, networks, anywhere. */
export function showFullTextOnHover(): () => void {
  const over = (e: MouseEvent): void => {
    let el = e.target instanceof HTMLElement ? e.target : null
    for (let up = 0; el && up < 4; up++, el = el.parentElement) {
      const style = getComputedStyle(el)
      const clipped =
        (style.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) ||
        (style.webkitLineClamp !== 'none' && el.scrollHeight > el.clientHeight + 1)
      // A title this set earlier goes once the text fits again (the window got wider).
      if (!clipped && el.dataset.fullTitle) {
        el.removeAttribute('title')
        delete el.dataset.fullTitle
      }
      if (!clipped) continue
      if (!el.title || el.dataset.fullTitle) {
        el.title = el.textContent?.trim() ?? ''
        el.dataset.fullTitle = '1'
      }
      return
    }
  }
  document.addEventListener('mouseover', over)
  return () => document.removeEventListener('mouseover', over)
}
