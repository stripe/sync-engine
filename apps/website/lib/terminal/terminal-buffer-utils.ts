export type TerminalBuffer = {
  command: string
  caretIndex: number
}

export type SelectionRange = {
  start: number
  end: number
}

export function getSelectionRange(
  selectionAnchor: number | null,
  caretIndex: number,
): SelectionRange | null {
  if (selectionAnchor === null) return null
  return {
    start: Math.min(selectionAnchor, caretIndex),
    end: Math.max(selectionAnchor, caretIndex),
  }
}

export function hasSelection(range: SelectionRange | null): range is SelectionRange {
  return range !== null && range.start !== range.end
}

function replaceRange(command: string, range: SelectionRange, replacement: string): string {
  return `${command.slice(0, range.start)}${replacement}${command.slice(range.end)}`
}

export function replaceSelection(
  buffer: TerminalBuffer,
  range: SelectionRange,
  replacement: string,
): TerminalBuffer {
  return {
    command: replaceRange(buffer.command, range, replacement),
    caretIndex: range.start + replacement.length,
  }
}

export function deleteSelection(
  buffer: TerminalBuffer,
  range: SelectionRange,
): TerminalBuffer {
  return {
    command: replaceRange(buffer.command, range, ""),
    caretIndex: range.start,
  }
}

export function insertTextAtCaret(buffer: TerminalBuffer, text: string): TerminalBuffer {
  return {
    command: `${buffer.command.slice(0, buffer.caretIndex)}${text}${buffer.command.slice(buffer.caretIndex)}`,
    caretIndex: buffer.caretIndex + text.length,
  }
}

export function deleteBackwardCharacter(buffer: TerminalBuffer): TerminalBuffer {
  if (buffer.caretIndex === 0) return buffer
  return {
    command: `${buffer.command.slice(0, buffer.caretIndex - 1)}${buffer.command.slice(buffer.caretIndex)}`,
    caretIndex: buffer.caretIndex - 1,
  }
}

export function deleteForwardCharacter(buffer: TerminalBuffer): TerminalBuffer {
  if (buffer.caretIndex >= buffer.command.length) return buffer
  return {
    command: `${buffer.command.slice(0, buffer.caretIndex)}${buffer.command.slice(buffer.caretIndex + 1)}`,
    caretIndex: buffer.caretIndex,
  }
}

export function deleteBackwardWord(
  buffer: TerminalBuffer,
  getPreviousWordStart: (command: string, caretIndex: number) => number,
): TerminalBuffer {
  if (buffer.caretIndex === 0) return buffer
  const newCaretIndex = getPreviousWordStart(buffer.command, buffer.caretIndex)
  return {
    command: `${buffer.command.slice(0, newCaretIndex)}${buffer.command.slice(buffer.caretIndex)}`,
    caretIndex: newCaretIndex,
  }
}

export function deleteForwardWord(
  buffer: TerminalBuffer,
  getNextWordEnd: (command: string, caretIndex: number) => number,
): TerminalBuffer {
  if (buffer.caretIndex >= buffer.command.length) return buffer
  const deleteEndIndex = getNextWordEnd(buffer.command, buffer.caretIndex)
  return {
    command: `${buffer.command.slice(0, buffer.caretIndex)}${buffer.command.slice(deleteEndIndex)}`,
    caretIndex: buffer.caretIndex,
  }
}
