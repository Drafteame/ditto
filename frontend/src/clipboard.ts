// navigator.clipboard only exists in secure contexts. The dashboard opened
// by LAN IP (the QR code flow) is plain http, so fall back to the older
// select-and-copy command there.
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text)
  const el = document.createElement('textarea')
  el.value = text
  el.setAttribute('readonly', '')
  el.style.position = 'fixed'
  el.style.opacity = '0'
  document.body.appendChild(el)
  el.select()
  const ok = document.execCommand('copy')
  el.remove()
  if (!ok) throw new Error('copying is not available in this browser')
}
