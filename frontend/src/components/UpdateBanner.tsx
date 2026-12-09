import { useState } from 'react'
import type { UpdateInfo } from '../types'
import * as api from '../api'
import { errorMessage } from '../errors'
import { Download } from './icons'

interface UpdateBannerProps {
  info: UpdateInfo
  onDismiss: () => void
}

/**
 * Offers a newer release. Update installs it in place and Ditto restarts;
 * builds that cannot update themselves, or a failed update, get the download
 * link instead.
 */
export function UpdateBanner({ info, onDismiss }: UpdateBannerProps) {
  const [updating, setUpdating] = useState(false)
  const [error, setError] = useState('')

  const handleUpdate = async () => {
    setUpdating(true)
    setError('')
    try {
      // On success Ditto quits and the new version opens, so the banner
      // stays on "Updating…" until the window closes.
      await api.installUpdate()
    } catch (err) {
      setError(errorMessage(err))
      setUpdating(false)
    }
  }

  const handleDownload = (e: React.MouseEvent) => {
    e.preventDefault()
    void api.openUrl(info.download_url)
  }

  const canUpdate = info.can_install && !error
  let message = `Ditto ${info.latest} is available (you have ${info.current}).`
  if (updating) message = `Installing Ditto ${info.latest}. Ditto will restart when it is done.`
  else if (error) message = `The update failed: ${error}. You can download it instead.`
  else if (canUpdate) message += ' Ditto will restart to update.'

  return (
    <div className="update" role="status">
      <Download />
      <span className="flex-1">{message}</span>
      {canUpdate ? (
        <button type="button" onClick={handleUpdate} disabled={updating} className="link">
          {updating ? 'Updating…' : 'Update'}
        </button>
      ) : (
        <a href={info.download_url} onClick={handleDownload} className="link">
          Download
        </a>
      )}
      {!updating && (
        <button type="button" onClick={onDismiss} className="dismiss">
          Dismiss
        </button>
      )}
    </div>
  )
}
