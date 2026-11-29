import { useCallback } from 'react'
import type { Mock } from '../../types'
import * as api from '../../api'
import { describeSequence, worstSequenceStatus } from '../../sequence'
import { getMatchPills } from '../../mockDraft'
import { statusClass } from '../../status'
import { Edit, Refresh, Sequence, Trash } from '../icons'
import { useConfirm } from '../ConfirmDialog'
import { showToast } from '../../stores/useToastStore'
import { reloadMocks } from '../../actions'
import { useMockStore } from '../../stores/useMockStore'
import { errorMessage } from '../../errors'

export function MocksPanel({
  mocks,
  onMocksChanged,
  onEditMock,
  onCreateMock,
}: {
  mocks: Mock[]
  onMocksChanged: () => void
  onEditMock: (id: string) => void
  onCreateMock: () => void
}) {
  const handleToggle = useCallback(
    async (id: string) => {
      try {
        const result = await api.toggleMock(id)
        if (result.disabled_duplicates?.length) {
          showToast(`${result.disabled_duplicates.length} duplicate mock(s) auto-disabled`, 'warn')
        }
        onMocksChanged()
      } catch (err) {
        showToast(`Failed to toggle mock: ${errorMessage(err)}`, 'warn')
      }
    },
    [onMocksChanged],
  )

  const confirm = useConfirm()
  const loadErrors = useMockStore(state => state.loadErrors)

  const handleDelete = useCallback(
    async (id: string, mock: Mock) => {
      const ok = await confirm({
        title: 'Delete mock?',
        message: (
          <>
            <code className="font-mono text-fg-0">
              {mock.method.toUpperCase()} {mock.path}
            </code>{' '}
            will be removed and its JSON file deleted from disk.
          </>
        ),
        confirmLabel: 'Delete',
        danger: true,
      })
      if (!ok) return
      try {
        await api.deleteMock(id)
        onMocksChanged()
        showToast('Mock deleted')
      } catch (err) {
        console.error('Failed to delete mock:', err)
        showToast(`Failed to delete mock: ${errorMessage(err)}`, 'warn')
      }
    },
    [confirm, onMocksChanged],
  )

  return (
    <div className="flex-1 flex flex-col overflow-hidden min-h-0">
      <div className="sb-section pb-2">
        <div className="sb-label">
          <span>
            Mocks <span className="count">{mocks.length}</span>
          </span>
          <span className="flex items-center gap-2">
            <button type="button" className="link" onClick={() => void reloadMocks()} aria-label="Reload mocks" data-tip="Reload mock files from disk" data-tip-side="left">
              <Refresh size={12} />
            </button>
            <button type="button" className="link" onClick={onCreateMock} title="Create new mock">
              + New
            </button>
          </span>
        </div>
      </div>
      {loadErrors.length > 0 && (
        <div role="alert" className="mx-4 mb-2 text-[11.5px] text-warn">
          {loadErrors.length === 1 ? 'A mock file was skipped' : `${loadErrors.length} mock files were skipped`}:
          <ul className="mt-1 font-mono text-[11px] break-all">
            {loadErrors.map(error => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex-1 overflow-y-auto min-h-0">
        {mocks.length === 0 ? (
          <div className="px-4 py-6 text-center text-[11.5px] text-fg-3">
            No mocks yet. Click <span className="text-accent font-semibold">+ New</span> to create one.
          </div>
        ) : (
          mocks.map(mock => (
            <MockItem
              key={mock.source}
              mock={mock}
              onToggle={handleToggle}
              onEdit={onEditMock}
              onDelete={handleDelete}
            />
          ))
        )}
      </div>
    </div>
  )
}

function MockItem({
  mock,
  onToggle,
  onEdit,
  onDelete,
}: {
  mock: Mock
  onToggle: (id: string) => void
  onEdit: (id: string) => void
  onDelete: (id: string, mock: Mock) => void
}) {
  const methodUpper = mock.method.toUpperCase()
  const pills = getMatchPills(mock.match)
  const isSequence = mock.response_mode === 'sequence'
  const seqDisplay = isSequence ? describeSequence(mock.sequence) : null
  const seqWorstStatus = isSequence ? worstSequenceStatus(mock) : null
  const displayStatus = seqWorstStatus ?? mock.status

  return (
    <div className={`mock-row ${mock.enabled ? '' : 'disabled'}`} onClick={() => onEdit(mock.source)}>
      <button
        type="button"
        className={`switch ${mock.enabled ? 'on' : ''}`}
        onClick={e => {
          e.stopPropagation()
          onToggle(mock.source)
        }}
        aria-label={mock.enabled ? 'Disable mock' : 'Enable mock'}
      />
      <span className={`method ${methodUpper}`}>{methodUpper}</span>
      <span
        className={`mock-status ${statusClass(displayStatus)}`}
        title={
          seqWorstStatus !== null
            ? mock.sequence?.on_end === 'reset'
              ? `Sequence — highest status across steps and fallback: ${displayStatus}`
              : mock.sequence?.on_end === 'proxy'
                ? `Sequence — highest status across mocked steps before proxying: ${displayStatus}`
              : `Sequence — highest status across steps: ${displayStatus}`
            : `Status ${displayStatus}`
        }
      >
        {displayStatus}
      </span>
      <span className="mock-path" title={mock.path}>
        {mock.path}
      </span>
      {seqDisplay && (
        <span className="mock-seq-badge" title={seqDisplay.tooltip}>
          <Sequence size={11} />
          <span className="mock-seq-count">{seqDisplay.label}</span>
        </span>
      )}
      <div className="mock-actions">
        <button
          type="button"
          className="icon-btn"
          onClick={e => {
            e.stopPropagation()
            onEdit(mock.source)
          }}
          title="Edit mock"
          aria-label="Edit"
        >
          <Edit size={14} />
        </button>
        <button
          type="button"
          className="icon-btn danger"
          onClick={e => {
            e.stopPropagation()
            onDelete(mock.source, mock)
          }}
          title="Delete mock"
          aria-label="Delete"
        >
          <Trash size={14} />
        </button>
      </div>
      {pills.length > 0 && (
        <div className="mock-match-pills">
          {pills.map((pill, i) => (
            <span key={i} className="pill-q" title={pill}>
              {pill}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
