// Loaded only by the isolated Electron renderer fixtures.
window.primaryButtonIssues = async (...labels) => {
  const issues = []
  for (const label of labels) {
    const button = [...document.querySelectorAll('button')].find(element =>
      element.getClientRects().length && (element.getAttribute('aria-label') || element.textContent.trim()) === label)
    if (!button) {
      issues.push(label + ' missing')
      continue
    }
    await Promise.all(button.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished))
    const style = getComputedStyle(button)
    const icon = button.querySelector('svg')
    const rect = button.getBoundingClientRect()
    const probe = document.createElement('span')
    probe.style.cssText = 'position:absolute;background:var(--ui-color-accent);color:var(--ui-accent-on)'
    button.append(probe)
    const theme = getComputedStyle(probe)
    if (style.backgroundColor !== theme.backgroundColor || style.color !== theme.color)
      issues.push(label + ' theme ' + style.backgroundColor + ' / ' + style.color)
    probe.remove()
    if (!button.classList.contains('ui-btn-primary') || !button.textContent.trim() ||
        !icon || icon.getAttribute('aria-hidden') !== 'true' || icon.getBoundingClientRect().width !== 16)
      issues.push(label + ' icon or label')
    if (rect.height !== 32 || style.borderRadius !== '20px' || style.columnGap !== '4px' ||
        style.paddingLeft !== '16px' || style.fontWeight !== '600' || button.scrollWidth > button.clientWidth + 1 ||
        rect.left < 0 || rect.right > innerWidth)
      issues.push(label + ' layout ' + JSON.stringify(rect) + ' ' + style.borderRadius)
  }
  return issues
}
