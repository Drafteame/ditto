import { useState } from 'react'
import type { ServerInfo } from '../../types'
import { copyText } from '../../clipboard'
import { Copy } from '../icons'
import { showToast } from '../../stores/useToastStore'

export function ConnectPanel({ serverInfo }: { serverInfo: ServerInfo | null }) {
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null)

  if (!serverInfo) return null

  const scheme = serverInfo.https ? 'https' : 'http'
  const urls = [
    { label: 'Android', url: `${scheme}://10.0.2.2:${serverInfo.port}` },
    { label: 'iOS sim', url: `${scheme}://localhost:${serverInfo.port}` },
    ...(serverInfo.local_ips?.length
      ? [{ label: 'Device', url: `${scheme}://${serverInfo.local_ips[0]}:${serverInfo.port}` }]
      : []),
  ]

  const copyUrl = (url: string) => {
    copyText(url).then(() => {
      setCopiedUrl(url)
      setTimeout(() => setCopiedUrl(null), 1200)
    }, () => showToast('Could not copy to the clipboard', 'warn'))
  }

  return (
    <div className="sb-section">
      <div className="sb-label">Connect your app</div>
      <div className="connect">
        {urls.map(({ label, url }) => {
          const isCopied = copiedUrl === url
          return (
            <div key={label} className="contents">
              <span className="label">{label}</span>
              <span
                onClick={() => copyUrl(url)}
                title="Click to copy"
                className={`url ${isCopied ? 'copied' : ''}`}
              >
                {isCopied ? 'Copied!' : url}
              </span>
              <button type="button" className="copy" onClick={() => copyUrl(url)} title="Copy">
                <Copy />
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// --- Saved Channels Panel ---
