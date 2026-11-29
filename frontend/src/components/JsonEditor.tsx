// A JSON text editor: a textarea over a highlighted mirror, with find,
// match navigation and a Format button.
import { useEffect, useCallback, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { useCopy } from '../hooks/useCopy'
import { useSearch } from '../hooks/useSearch'
import { Alert, Braces, Check, Copy } from './icons'
import { SearchBar } from './SearchBar'
import { errorMessage } from '../errors'

function syncOverlayScroll(
  textarea: HTMLTextAreaElement | null,
  mirror: HTMLPreElement | null,
) {
  if (!textarea || !mirror) return
  mirror.scrollTop = textarea.scrollTop
  mirror.scrollLeft = textarea.scrollLeft
}

function scrollMatchInEditableOverlay(
  textarea: HTMLTextAreaElement | null,
  mirror: HTMLPreElement | null,
  match: HTMLElement | null,
) {
  if (!textarea || !mirror || !match) return

  const targetTop = Math.max(0, match.offsetTop - textarea.clientHeight / 3)
  const targetLeft = Math.max(0, match.offsetLeft - textarea.clientWidth / 3)

  textarea.scrollTop = targetTop
  textarea.scrollLeft = targetLeft
  mirror.scrollTop = targetTop
  mirror.scrollLeft = targetLeft
}

export function JsonEditor({ id, value, onChange }: { id?: string; value: string; onChange: (v: string) => void }) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const preRef = useRef<HTMLPreElement>(null)
  const matchRefs = useRef<Array<HTMLSpanElement | null>>([])
  // Tracks whether the current idx change was triggered by an explicit go()
  // call (Enter / arrow buttons) vs. an automatic reset from query change.
  const explicitNavRef = useRef(false)
  // Tracks the last query we scrolled to, so we can ignore match recalculations
  // caused by the textarea value changing (not by the user typing a new query).
  const lastScrolledQueryRef = useRef('')

  const search = useSearch(value)
  const { copied, handleCopy } = useCopy(value)

  // Highlighted content rendered in the pre overlay
  const highlightedContent = useMemo(() => {
    const q = search.query.trim()
    if (!q || search.matches.length === 0) return value
    const parts: ReactNode[] = []
    let last = 0
    search.matches.forEach((start, i) => {
      const end = start + q.length
      if (start > last) parts.push(value.slice(last, start))
      parts.push(
        <span
          key={`${start}-${i}`}
          ref={el => {
            matchRefs.current[i] = el
          }}
          className={i === search.idx ? 'match active' : 'match'}
        >
          {value.slice(start, end)}
        </span>,
      )
      last = end
    })
    if (last < value.length) parts.push(value.slice(last))
    return parts
  }, [value, search.query, search.matches, search.idx])

  // Keep the pre scroll in sync with the textarea scroll
  const syncScroll = useCallback(() => {
    syncOverlayScroll(textareaRef.current, preRef.current)
  }, [])

  // Explicit navigation (Enter / ↑↓ buttons): focus + select + scroll.
  // Only acts when goExplicit() set the flag — ignores changes caused by editing.
  useEffect(() => {
    if (!explicitNavRef.current || search.matches.length === 0) return
    explicitNavRef.current = false
    const start = search.matches[search.idx]
    const end = start + search.query.trim().length
    requestAnimationFrame(() => {
      const ta = textareaRef.current
      const activeMatch = matchRefs.current[search.idx]
      if (!ta) return
      ta.focus({ preventScroll: true })
      ta.setSelectionRange(start, end)
      scrollMatchInEditableOverlay(ta, preRef.current, activeMatch)
    })
  }, [search.idx, search.matches, search.query])

  // Query-change navigation: scroll to the first match only when the search
  // query itself changes. We guard with a ref so that match recalculations
  // caused by typing in the textarea (same query, different text) are ignored.
  useEffect(() => {
    if (lastScrolledQueryRef.current === search.query) return
    lastScrolledQueryRef.current = search.query
    if (!search.query.trim() || search.matches.length === 0) return
    requestAnimationFrame(() => {
      scrollMatchInEditableOverlay(textareaRef.current, preRef.current, matchRefs.current[0])
    })
  }, [search.query, search.matches])

  // Wraps go() so the effect above knows it was an intentional navigation
  const { go } = search
  const goExplicit = useCallback(
    (dir: 1 | -1) => {
      explicitNavRef.current = true
      go(dir)
    },
    [go],
  )

  const { error, lineCount } = useMemo(() => {
    const lines = value.split('\n').length
    if (!value.trim()) return { error: null as string | null, lineCount: lines }
    try {
      JSON.parse(value)
      return { error: null, lineCount: lines }
    } catch (e) {
      return { error: errorMessage(e), lineCount: lines }
    }
  }, [value])

  const handleFormat = useCallback(() => {
    const text = value.trim()
    if (!text) return
    // Save scroll before onChange so the viewport doesn't jump after reformatting.
    const savedScroll = textareaRef.current?.scrollTop ?? 0
    const restoreScroll = () =>
      requestAnimationFrame(() => {
        if (textareaRef.current) textareaRef.current.scrollTop = savedScroll
        if (preRef.current) preRef.current.scrollTop = savedScroll
      })
    try {
      onChange(JSON.stringify(JSON.parse(text), null, 2))
      restoreScroll()
      return
    } catch {
      // Not valid JSON yet; retry without trailing commas below.
    }
    try {
      // Strip trailing commas before } or ] and retry
      const cleaned = text.replace(/,(\s*[}\]])/g, '$1')
      onChange(JSON.stringify(JSON.parse(cleaned), null, 2))
      restoreScroll()
    } catch {
      // Still invalid: leave the text as typed; the editor shows the parse error.
    }
  }, [value, onChange])

  return (
    <div className="json-editor">
      <SearchBar {...search} go={goExplicit}>
        <button
          type="button"
          className="btn ghost icon"
          style={{ width: 22, height: 22 }}
          disabled={!value.trim()}
          onClick={handleFormat}
          title="Format JSON"
        >
          <Braces size={12} />
        </button>
        <button
          type="button"
          className="btn ghost icon"
          style={{ width: 22, height: 22, color: copied ? 'var(--accent)' : undefined }}
          onClick={handleCopy}
          title="Copy JSON"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
        </button>
      </SearchBar>
      <div className="json-editor-overlay">
        <pre ref={preRef} className="json-editor-pre" aria-hidden="true">
          {highlightedContent}
        </pre>
        <textarea
          id={id}
          ref={textareaRef}
          value={value}
          onChange={e => onChange(e.target.value)}
          onScroll={syncScroll}
          spellCheck={false}
        />
      </div>
      <div className={`json-status ${error ? 'err' : 'ok'}`}>
        {error ? (
          <>
            <Alert />
            <span>{error}</span>
          </>
        ) : (
          <>
            <Check />
            <span>Valid JSON · {lineCount} lines</span>
          </>
        )}
      </div>
    </div>
  )
}
