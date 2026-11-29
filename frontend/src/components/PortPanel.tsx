import { useState, useCallback } from 'react'
import type { ServerInfo } from '../types'
import * as api from '../api'
import { showToast } from '../stores/useToastStore'
import { errorMessage } from '../errors'

/** Changes the port Ditto listens on and follows the dashboard there. */
export function PortPanel({ serverInfo }: { serverInfo: ServerInfo | null }) {
  const [portValue, setPortValue] = useState<string | null>(null)
  const [portError, setPortError] = useState('')
  const [suggestions, setSuggestions] = useState<number[]>([])

  const displayPort = portValue ?? String(serverInfo?.port ?? 8888)

  // Asks the server to move to `port` and follows it there. A suggested
  // port goes through the same path as a typed one, errors included.
  const applyPort = useCallback(async (port: number) => {
    setPortError('')
    setSuggestions([])
    try {
      const data = await api.changePort(port)
      if (data.error) {
        setPortError(data.error)
        if (data.suggestions?.length) setSuggestions(data.suggestions)
        return
      }
      showToast(`Port changed to ${data.port}, reconnecting...`)
      await api.waitForPort(data.port!)
      // Same scheme and host the dashboard was opened with (https, LAN IP).
      const next = new URL(window.location.href)
      next.port = String(data.port)
      next.pathname = '/__ditto__/'
      window.location.href = next.toString()
    } catch (err) {
      setPortError(`Failed to change port: ${errorMessage(err)}`)
    }
  }, [])

  const handleChangePort = useCallback(async () => {
    const port = parseInt(displayPort)
    if (!port || port < 1024 || port > 65535) {
      setPortError('Port must be between 1024 and 65535')
      return
    }
    await applyPort(port)
  }, [displayPort, applyPort])

  const selectPort = useCallback(
    (p: number) => {
      setPortValue(String(p))
      void applyPort(p)
    },
    [applyPort],
  )

  return (
    <div>
      <div className="field">
        <input
          id="settings-port"
          aria-label="Port"
          type="number"
          min={1024}
          max={65535}
          value={displayPort}
          onChange={e => setPortValue(e.target.value)}
          className="input"
          onKeyDown={e => e.key === 'Enter' && handleChangePort()}
        />
        <button type="button" onClick={handleChangePort} className="btn">
          Set
        </button>
      </div>
      {portError && <div className="mt-2 text-[11px] text-err">{portError}</div>}
      {suggestions.length > 0 && (
        <div className="mt-2 flex gap-1.5 flex-wrap">
          {suggestions.map(p => (
            <button
              key={p}
              type="button"
              onClick={() => selectPort(p)}
              className="bg-bg-0 border border-line text-accent px-2 py-0.5 rounded-sm text-[11px] font-mono cursor-pointer hover:border-accent hover:bg-[color-mix(in_oklch,var(--accent)_12%,transparent)]"
            >
              {p}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

