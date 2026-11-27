export function getSidebarRowBackground({
  isFocused,
  isSelected,
  rowSelectedFocus,
  rowSelected,
}: {
  isFocused: boolean
  isSelected: boolean
  rowSelectedFocus: string
  rowSelected: string
}): string {
  if (isFocused) return rowSelectedFocus
  if (isSelected) return rowSelected
  return "transparent"
}

export function getSidebarIndicatorColor({
  isLoaded,
  isFocused,
  indicator,
  indicatorDim,
}: {
  isLoaded: boolean
  isFocused: boolean
  indicator: string
  indicatorDim: string
}): string {
  if (isLoaded) return indicator
  if (isFocused) return indicatorDim
  return "transparent"
}

export function getHeaderCellBackground({
  isFocusedPane,
  isSelectedCol,
  headerCellSelected,
}: {
  isFocusedPane: boolean
  isSelectedCol: boolean
  headerCellSelected: string
}): string {
  return isFocusedPane && isSelectedCol ? headerCellSelected : "transparent"
}

export function getDataRowBackground({
  isCursorRow,
  hasActiveRange,
  rowSelected,
}: {
  isCursorRow: boolean
  hasActiveRange: boolean
  rowSelected: string
}): string {
  if (isCursorRow && !hasActiveRange) return rowSelected
  return "transparent"
}

export function getDataCellVisuals({
  isCursor,
  inRange,
  textBright,
  text,
  cellSelectedFocus,
  rangeSelected,
}: {
  isCursor: boolean
  inRange: boolean
  textBright: string
  text: string
  cellSelectedFocus: string
  rangeSelected: string
}): {
  color: string
  backgroundColor: string
} {
  return {
    color: isCursor || inRange ? textBright : text,
    backgroundColor: isCursor
      ? cellSelectedFocus
      : inRange
        ? rangeSelected
        : "transparent",
  }
}

export function getColumnBorder({
  index,
  lastIndex,
  borderColor,
}: {
  index: number
  lastIndex: number
  borderColor: string
}): string {
  return index < lastIndex ? `1px solid ${borderColor}` : "none"
}
