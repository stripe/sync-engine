export type CellCoord = { row: number; col: number }

export type NormalizedRange = {
  minRow: number
  maxRow: number
  minCol: number
  maxCol: number
}

export type ArrowKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight"

type GridBounds = {
  maxRow: number
  maxCol: number
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

export function normalizeRange(
  anchor: CellCoord,
  cursor: CellCoord,
): NormalizedRange {
  return {
    minRow: Math.min(anchor.row, cursor.row),
    maxRow: Math.max(anchor.row, cursor.row),
    minCol: Math.min(anchor.col, cursor.col),
    maxCol: Math.max(anchor.col, cursor.col),
  }
}

export function isCellInRange(
  row: number,
  col: number,
  range: NormalizedRange | null,
): boolean {
  if (!range) return false
  return (
    row >= range.minRow &&
    row <= range.maxRow &&
    col >= range.minCol &&
    col <= range.maxCol
  )
}

export function getNextSelectionAnchor(
  currentAnchor: CellCoord | null,
  isShiftRangeSelection: boolean,
  cursor: CellCoord,
): CellCoord | null {
  if (!isShiftRangeSelection) return null
  return currentAnchor ?? cursor
}

export function getJumpTargetForArrow(
  key: ArrowKey,
  cursor: CellCoord,
  bounds: GridBounds,
): CellCoord {
  switch (key) {
    case "ArrowUp":
      return { row: 0, col: cursor.col }
    case "ArrowDown":
      return { row: bounds.maxRow, col: cursor.col }
    case "ArrowLeft":
      return { row: cursor.row, col: 0 }
    case "ArrowRight":
      return { row: cursor.row, col: bounds.maxCol }
  }
}

export function getStepTargetForArrow(
  key: ArrowKey,
  cursor: CellCoord,
  bounds: GridBounds,
): CellCoord {
  switch (key) {
    case "ArrowUp":
      return { row: clamp(cursor.row - 1, 0, bounds.maxRow), col: cursor.col }
    case "ArrowDown":
      return { row: clamp(cursor.row + 1, 0, bounds.maxRow), col: cursor.col }
    case "ArrowLeft":
      return { row: cursor.row, col: clamp(cursor.col - 1, 0, bounds.maxCol) }
    case "ArrowRight":
      return { row: cursor.row, col: clamp(cursor.col + 1, 0, bounds.maxCol) }
  }
}
