import { useEffect, useRef, useState } from 'react'
import * as api from '../api'
import { copyText } from '../clipboard'
import { showToast } from '../stores/useToastStore'
import type { ServerInfo } from '../types'
import { Copy, X } from './icons'
import { Modal } from './Modal'

interface ConnectModalProps {
  serverInfo: ServerInfo | null
  /** Shows the QR code; hidden on a phone, which is what would scan it. */
  showQR: boolean
  onClose: () => void
}

/** How to point an app at Ditto: HTTP and WebSocket URLs per platform, and a QR code. */
export function ConnectModal({ serverInfo, showQR, onClose }: ConnectModalProps) {
  const scheme = serverInfo?.https ? 'https' : 'http'
  const wsScheme = serverInfo?.https ? 'wss' : 'ws'
  const port = serverInfo?.port ?? 8888
  const hosts = [
    { label: 'Android emulator', host: '10.0.2.2' },
    { label: 'iOS simulator', host: 'localhost' },
    ...(serverInfo?.local_ips ?? []).map(ip => ({ label: `Device (${ip})`, host: ip })),
  ]

  return (
    <Modal label="Connect your app" onClose={onClose} style={{ width: 520 }}>
      <div className="modal-head">
        <h2>Connect your app</h2>
        <div className="flex-1" />
        <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Close">
          <X />
        </button>
      </div>
      <div className="modal-body">
        <section className="connect-section">
          <h3>HTTP base URL</h3>
          <UrlRows rows={hosts.map(({ label, host }) => ({ label, url: `${scheme}://${host}:${port}` }))} />
          <p>
            Use it as your app's API base URL. Requests that match a mock are answered by Ditto;
            the rest go to the Target URL.
          </p>
        </section>
        <section className="connect-section">
          <h3>WebSocket URL</h3>
          <UrlRows rows={hosts.map(({ label, host }) => ({ label, url: `${wsScheme}://${host}:${port}/__ditto__/socket` }))} />
          <p>
            Without <code>?adapter=</code> Ditto speaks plain JSON. Add <code>?adapter=appsync</code>,{' '}
            <code>relay</code> or a profile name such as <code>appsync-draftea</code> to match your backend.
          </p>
        </section>
        {showQR && <QRSection />}
      </div>
    </Modal>
  )
}

function UrlRows({ rows }: { rows: { label: string; url: string }[] }) {
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null)

  const copyUrl = (url: string) => {
    copyText(url).then(() => {
      setCopiedUrl(url)
      setTimeout(() => setCopiedUrl(null), 1200)
    }, () => showToast('Could not copy to the clipboard', 'warn'))
  }

  return (
    <div className="connect">
      {rows.map(({ label, url }) => (
        <div key={url} className="contents">
          <span className="label">{label}</span>
          <button type="button" onClick={() => copyUrl(url)} title="Copy" className={`url text-left ${copiedUrl === url ? 'copied' : ''}`}>
            {copiedUrl === url ? 'Copied!' : url}
          </button>
          <button type="button" className="copy" onClick={() => copyUrl(url)} aria-label={`Copy ${label} URL`}>
            <Copy />
          </button>
        </div>
      ))}
    </div>
  )
}

/** A QR code that opens this dashboard on a phone. */
function QRSection() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [url, setUrl] = useState('')

  useEffect(() => {
    api.fetchQR().then(async ({ blob, url }) => {
      const img = await createImageBitmap(blob)
      const canvas = canvasRef.current
      if (!canvas) return
      canvas.width = img.width
      canvas.height = img.height
      canvas.getContext('2d')?.drawImage(img, 0, 0)
      setUrl(url)
    }).catch((err: unknown) => {
      console.error('Failed to generate QR code:', err)
    })
  }, [])

  return (
    <section className="connect-section">
      <h3>Open the dashboard on your phone</h3>
      <div className="connect-qr">
        <canvas ref={canvasRef} aria-label="QR code for the dashboard URL" />
        <p>
          Scan it with the phone's camera to see the request log there.
          {url && <><br /><code>{url}</code></>}
        </p>
      </div>
    </section>
  )
}
