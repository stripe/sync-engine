import React from 'react'
import { Box, Text, renderToString } from 'ink'
import type { ProgressPayload, StreamProgress } from '@stripe/sync-protocol'

const STATUS_ICON: Record<string, { symbol: string; color: string }> = {
  not_started: { symbol: '○', color: 'gray' },
  started: { symbol: '●', color: 'yellow' },
  completed: { symbol: '●', color: 'green' },
  skipped: { symbol: '⏭', color: 'gray' },
  errored: { symbol: '●', color: 'red' },
}

function truncate(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, max - 1) + '…'
}

function shortDate(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
}

function formatRangeBar(
  timeRange: { gte: string; lt: string },
  completedRanges: { gte: string; lt: string }[]
): string | null {
  const totalStart = new Date(timeRange.gte).getTime()
  const totalEnd = new Date(timeRange.lt).getTime()
  const totalMs = totalEnd - totalStart
  if (totalMs <= 0) return null
  const width = 40
  // Build per-column fractional coverage, then threshold to decide fill.
  // Each column tracks what fraction of its time span is completed.
  const colCoverage = new Float64Array(width)
  const colSpanMs = totalMs / width
  for (const r of completedRanges) {
    const rStart = Math.max(new Date(r.gte).getTime(), totalStart)
    const rEnd = Math.min(new Date(r.lt).getTime(), totalEnd)
    if (rEnd <= rStart) continue
    const startCol = Math.floor(((rStart - totalStart) / totalMs) * width)
    const endCol = Math.floor(((rEnd - totalStart) / totalMs) * width)
    for (let i = Math.max(0, startCol); i < Math.min(width, endCol + 1); i++) {
      const colStart = totalStart + i * colSpanMs
      const colEnd = colStart + colSpanMs
      const overlap = Math.min(rEnd, colEnd) - Math.max(rStart, colStart)
      if (overlap > 0) colCoverage[i] += overlap / colSpanMs
    }
  }
  const cols = Array.from(colCoverage, (c) => c >= 1.0 - 1e-9)
  const bar = cols.map((c) => (c ? '\u2588' : '\u2591')).join('')
  return `[${shortDate(timeRange.gte)} ${bar} ${shortDate(timeRange.lt)}]`
}

function StreamRow({
  name,
  stream,
  prev,
}: {
  key?: string
  name: string
  stream: StreamProgress
  prev?: StreamProgress
}) {
  const icon = STATUS_ICON[stream.status] ?? { symbol: '?', color: 'white' }
  const delta = prev ? stream.record_count - prev.record_count : 0
  const deltaStr = delta > 0 ? ` (+${delta})` : ''
  const showCount = stream.record_count > 0 || stream.status === 'completed'
  const rangeBar =
    stream.total_range && stream.completed_ranges
      ? formatRangeBar(stream.total_range, stream.completed_ranges)
      : null

  return (
    <Box flexDirection="column">
      <Box>
        <Box flexShrink={0}>
          <Text color={icon.color}>{icon.symbol} </Text>
        </Box>
        <Box minWidth={35} flexShrink={1}>
          <Text wrap="truncate-end">{name}</Text>
        </Box>
        {showCount && (
          <Box flexShrink={0}>
            <Text dimColor>
              {String(stream.record_count).padStart(8)} records{deltaStr ? deltaStr.padStart(9) : ''}
            </Text>
          </Box>
        )}
      </Box>
      {rangeBar && (
        <Box marginLeft={3}>
          <Text dimColor>{rangeBar}</Text>
        </Box>
      )}
      {(stream.status === 'skipped' || stream.status === 'errored') && stream.message && (
        <Box marginLeft={3}>
          <Text dimColor>{truncate(stream.message, 100)}</Text>
        </Box>
      )}
    </Box>
  )
}

export function ProgressHeader({
  progress,
  prev,
}: {
  progress: ProgressPayload
  prev?: ProgressPayload
}) {
  const streamEntries = Object.entries(progress.streams)
  const total = streamEntries.length
  const elapsed = (progress.elapsed_ms / 1000).toFixed(1)
  const totalRecords = streamEntries.reduce((sum, [, s]) => sum + s.record_count, 0)

  // Status breakdown counts
  const counts: Record<string, number> = {}
  for (const [, s] of streamEntries) {
    counts[s.status] = (counts[s.status] ?? 0) + 1
  }
  const statusParts: string[] = []
  if (counts.completed) statusParts.push(`${counts.completed} completed`)
  if (counts.started) statusParts.push(`${counts.started} started`)
  if (counts.errored) statusParts.push(`${counts.errored} errored`)
  if (counts.skipped) statusParts.push(`${counts.skipped} skipped`)
  if (counts.not_started) statusParts.push(`${counts.not_started} not_started`)
  const streamSummary = statusParts.join(', ')

  const statusLabel =
    progress.derived.status === 'failed'
      ? 'Sync failed'
      : progress.derived.status === 'succeeded'
        ? 'Sync complete'
        : 'Syncing'

  const statusColor =
    progress.derived.status === 'failed'
      ? 'red'
      : progress.derived.status === 'succeeded'
        ? 'green'
        : 'yellow'

  // Record delta (total across all streams)
  const prevTotalRecords = prev
    ? Object.values(prev.streams).reduce((sum, s) => sum + s.record_count, 0)
    : 0
  const recordDelta = prev ? totalRecords - prevTotalRecords : 0
  const recordDeltaStr = recordDelta > 0 ? ` (+${recordDelta})` : ''

  // Checkpoint delta
  const cpDeltaNum = prev ? progress.global_state_count - prev.global_state_count : 0
  const cpDeltaStr = cpDeltaNum > 0 ? ` (+${cpDeltaNum})` : ''

  // Global error (not attributable to a single stream)
  const errMsg =
    progress.connection_status?.status === 'failed'
      ? (progress.connection_status.message ?? 'Connection failed')
      : undefined
  const erroredStreams = streamEntries.filter(([, s]) => s.status === 'errored')
  const globalErr = errMsg && erroredStreams.length !== 1 ? errMsg : undefined

  // Right-align numbers so the line doesn't jump during fast sync.
  const recs = String(totalRecords).padStart(8)
  const recDelta = recordDeltaStr.padStart(9)
  const recRate = `${progress.derived.records_per_second.toFixed(1)}/s`.padStart(10)

  const cps = String(progress.global_state_count).padStart(8)
  const cpDelta = cpDeltaStr.padStart(9)
  const cpRate = `${progress.derived.states_per_second.toFixed(1)}/s`.padStart(10)

  const startedAt = new Date(progress.started_at).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  })

  return (
    <Box flexDirection="column">
      <Box>
        <Text wrap="truncate-end">
          <Text color={statusColor} bold>
            {statusLabel}
          </Text>
          <Text dimColor>
            {' '}
            {total} streams ({streamSummary}) — {elapsed}s — started {startedAt}
          </Text>
          {globalErr && <Text color="red"> — {truncate(globalErr, 100)}</Text>}
        </Text>
      </Box>
      <Box>
        <Text dimColor wrap="truncate-end">
          {recs} records{recDelta} {recRate}
          {progress.global_state_count > 0 ? ` ${cps} checkpoints${cpDelta} ${cpRate}` : ''}
        </Text>
      </Box>
    </Box>
  )
}

function estimateStreamRowLines(stream: StreamProgress): number {
  let lines = 1
  if (stream.total_range && stream.completed_ranges) {
    if (formatRangeBar(stream.total_range, stream.completed_ranges)) {
      lines += 1
    }
  }
  if (stream.status === 'errored' && stream.message) {
    lines += 1
  }
  return lines
}

function formatCompletedTopSummary(
  nonEmptyCompleted: [string, StreamProgress][],
  maxChars: number
): string {
  const sorted = [...nonEmptyCompleted].sort((a, b) => b[1].record_count - a[1].record_count)
  const shown: string[] = []
  let len = 0
  for (let i = 0; i < sorted.length; i++) {
    const [name, stream] = sorted[i]!
    const item = `${name} (${stream.record_count.toLocaleString('en-US')})`
    const remaining = sorted.length - i - 1
    const suffix = remaining > 0 ? `, +${remaining} more` : ''
    const sep = shown.length > 0 ? ', ' : ''
    if (shown.length > 0 && len + sep.length + item.length + suffix.length > maxChars) {
      break
    }
    shown.push(item)
    len += sep.length + item.length
  }
  const hidden = sorted.length - shown.length
  return hidden > 0 ? `${shown.join(', ')}, +${hidden} more` : shown.join(', ')
}

function formatQueuedSummary(notStarted: [string, StreamProgress][], maxChars: number): string {
  const prefix = `${notStarted.length} queued: `
  const available = Math.max(16, maxChars - prefix.length)
  const names = notStarted.map(([n]) => n).join(', ')
  return `${prefix}${truncate(names, available)}`
}

export function ProgressView({
  progress,
  prev,
  maxVisibleRows,
  maxWidth,
}: {
  progress: ProgressPayload
  prev?: ProgressPayload
  maxVisibleRows?: number
  maxWidth?: number
}) {
  const entries = Object.entries(progress.streams)
  const completed = entries.filter(([, s]) => s.status === 'completed')
  const errored = entries.filter(([, s]) => s.status === 'errored')
  const started = entries.filter(([, s]) => s.status === 'started')
  const skipped = entries.filter(([, s]) => s.status === 'skipped')
  const notStarted = entries.filter(([, s]) => s.status === 'not_started')

  const effectiveWidth = maxWidth ?? (process.stderr.isTTY ? (process.stderr.columns ?? 80) : 100)
  const summaryMaxChars = Math.max(40, effectiveWidth - 4)
  const rowCap =
    maxVisibleRows ??
    (process.stderr.isTTY ? Math.max(4, (process.stderr.rows ?? 24) - 8) : Infinity)

  const active = [...errored, ...started]
  const visibleActive: [string, StreamProgress][] = []
  let usedLines = 0
  for (let i = 0; i < active.length; i++) {
    const entry = active[i]!
    const itemLines = estimateStreamRowLines(entry[1])
    const remainingAfterThis = active.length - i - 1
    const reserve = remainingAfterThis > 0 ? 1 : 0
    if (visibleActive.length > 0 && usedLines + itemLines + reserve > rowCap) {
      break
    }
    visibleActive.push(entry)
    usedLines += itemLines
  }
  const hiddenActiveCount = active.length - visibleActive.length

  const emptyCompletedCount = completed.filter(([, s]) => s.record_count === 0).length
  const nonEmptyCompleted = completed.filter(([, s]) => s.record_count > 0)
  const completedSummary =
    emptyCompletedCount > 0
      ? `${completed.length} completed (${emptyCompletedCount} empty)`
      : `${completed.length} completed`
  const isFinished =
    progress.derived.status === 'succeeded' || progress.derived.status === 'failed'

  // Global connection error (not attributable to a specific stream)
  const globalErr =
    progress.connection_status?.status === 'failed'
      ? (progress.connection_status.message ?? 'Connection failed')
      : undefined

  return (
    <Box flexDirection="column">
      <ProgressHeader progress={progress} prev={prev} />
      <Box flexDirection="column" marginLeft={1}>
        {visibleActive.map(([name, stream]) => (
          <StreamRow key={name} name={name} stream={stream} prev={prev?.streams[name]} />
        ))}
        {hiddenActiveCount > 0 && (
          <Box>
            <Text dimColor wrap="truncate-end">
              … +{hiddenActiveCount} more active
            </Text>
          </Box>
        )}
        {completed.length > 0 && (
          <Box flexDirection="column">
            <Box>
              <Text wrap="truncate-end">
                <Text color="green">● </Text>
                <Text dimColor>{completedSummary}</Text>
              </Text>
            </Box>
            {isFinished && nonEmptyCompleted.length > 0 && (
              <Box marginLeft={2}>
                <Text dimColor wrap="truncate-end">
                  {formatCompletedTopSummary(nonEmptyCompleted, Math.max(36, summaryMaxChars - 2))}
                </Text>
              </Box>
            )}
          </Box>
        )}
        {skipped.length > 0 && (
          <Box>
            <Text wrap="truncate-end">
              <Text color="gray">⏭ </Text>
              <Text dimColor>{skipped.length} skipped</Text>
            </Text>
          </Box>
        )}
        {notStarted.length > 0 && (
          <Box>
            <Text wrap="truncate-end">
              <Text color="gray">○ </Text>
              <Text dimColor>{formatQueuedSummary(notStarted, summaryMaxChars)}</Text>
            </Text>
          </Box>
        )}
      </Box>
      {globalErr && (
        <Box marginTop={1}>
          <Text color="red">{truncate(globalErr, 120)}</Text>
        </Box>
      )}
    </Box>
  )
}

const columns = process.stdout.columns || 200

/**
 * Render progress header as a plain text string (no React/Ink dependency).
 */
export function formatProgressHeader(progress: ProgressPayload): string {
  const streamEntries = Object.entries(progress.streams)
  const total = streamEntries.length
  const elapsed = (progress.elapsed_ms / 1000).toFixed(1)
  const totalRecords = streamEntries.reduce((sum, [, s]) => sum + s.record_count, 0)

  const counts: Record<string, number> = {}
  for (const [, s] of streamEntries) {
    counts[s.status] = (counts[s.status] ?? 0) + 1
  }
  const parts: string[] = []
  if (counts.completed) parts.push(`${counts.completed} completed`)
  if (counts.started) parts.push(`${counts.started} started`)
  if (counts.errored) parts.push(`${counts.errored} errored`)
  if (counts.skipped) parts.push(`${counts.skipped} skipped`)
  if (counts.not_started) parts.push(`${counts.not_started} not_started`)

  const statusLabel =
    progress.derived.status === 'failed'
      ? 'Sync failed'
      : progress.derived.status === 'succeeded'
        ? 'Sync complete'
        : 'Syncing'

  const startedAt = new Date(progress.started_at).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  })

  const line1 = `${statusLabel} ${total} streams (${parts.join(', ')}) — ${elapsed}s — started ${startedAt}`
  const line2 = `${totalRecords.toLocaleString()} records, ${progress.derived.records_per_second.toFixed(1)}/s`

  return `${line1}\n  ${line2}`
}

/**
 * Render full progress as a plain text string (for logs, non-TTY output).
 */
export function formatProgress(
  progress: ProgressPayload,
  prev?: ProgressPayload,
  options?: { maxVisibleRows?: number; maxWidth?: number }
): string {
  return renderToString(
    <ProgressView
      progress={progress}
      prev={prev}
      maxVisibleRows={options?.maxVisibleRows}
      maxWidth={options?.maxWidth}
    />,
    { columns: options?.maxWidth ?? columns }
  )
}
