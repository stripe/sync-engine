"use client"

import {
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react"
import {
  clamp,
  getJumpTargetForArrow,
  getNextSelectionAnchor,
  getStepTargetForArrow,
  isCellInRange,
  normalizeRange,
  type ArrowKey,
  type CellCoord,
  type NormalizedRange,
} from "@/lib/database/grid-navigation"
import {
  getColumnBorder,
  getDataCellVisuals,
  getDataRowBackground,
  getHeaderCellBackground,
  getSidebarIndicatorColor,
  getSidebarRowBackground,
} from "@/lib/database/grid-style-helpers"
import { UI_COLORS } from "@/lib/ui-theme-tokens"

// ─── Constants ──────────────────────────────────────────────────────────────────

const ROW_HEIGHT = 32
const STATUS_BAR_HEIGHT = 34
const COL_CHAR_PAD = 2
const VIRTUAL_BUFFER = 5

// ─── Theme (matches terminal brand-purple palette) ──────────────────────────────

const T = {
  bg: "#0e0d22",
  paneBg: "#0c0b1d",
  headerBg: "#111027",
  statusBg: "#090818",
  border: "rgba(119, 112, 255, 0.22)",
  borderFocus: "rgba(119, 112, 255, 0.42)",
  text: "#cec9ff",
  textBright: "#f1f0ff",
  textMuted: "#8a85c2",
  textDim: "#514c80",
  rowHover: "rgba(99, 91, 255, 0.10)",
  rowSelected: "rgba(99, 91, 255, 0.18)",
  rowSelectedFocus: "rgba(99, 91, 255, 0.32)",
  cellSelectedFocus: "rgba(132, 124, 255, 0.42)",
  rangeSelected: "rgba(99, 91, 255, 0.24)",
  headerCellSelected: "rgba(132, 124, 255, 0.16)",
  indicator: UI_COLORS.dbIndicator,
  indicatorDim: UI_COLORS.dbIndicatorDim,
  kbd: "rgba(255,255,255,0.08)",
  kbdBorder: "rgba(119, 112, 255, 0.30)",
  kbdText: "#d1cdff",
} as const

// ─── Types ──────────────────────────────────────────────────────────────────────

type TableSchema = {
  name: string
  columns: string[]
  rows: string[][]
}

type FocusPane = "left" | "right"

// ─── Fake data seed helpers ─────────────────────────────────────────────────────

const NAMES = [
  "Alice", "Bob", "Carol", "David", "Eve", "Frank", "Grace", "Henry",
  "Iris", "Jack", "Kate", "Leo", "Mona", "Nick", "Olive", "Paul",
  "Quinn", "Rita", "Sam", "Tina",
]
const SURNAMES = [
  "Smith", "Park", "Chen", "Wilson", "Garcia", "Kumar", "Brown",
  "Kim", "Martinez", "Lee", "Taylor", "Moore", "Clark", "Hall",
]
const DOMAINS = ["gmail.com", "stripe.com", "acme.co", "corp.io", "example.com"]
const PLANS = ["free", "starter", "pro", "business", "enterprise"]
const STATUSES = ["active", "inactive", "pending", "trialing"]
const COUNTRIES = ["US", "UK", "DE", "FR", "JP", "CA", "AU", "BR", "IN", "KR"]
const CURRENCIES = ["usd", "eur", "gbp", "jpy", "cad"]
const PAY_METHODS = ["card", "bank_transfer", "sepa_debit", "us_bank"]
const PAY_STATUSES = ["succeeded", "pending", "failed", "refunded"]
const SUB_INTERVALS = ["month", "year"]
const EVT_TYPES = [
  "charge.succeeded", "charge.failed", "customer.created",
  "customer.updated", "invoice.paid", "invoice.created",
  "payment_intent.created", "subscription.updated",
]
const REASONS = [
  "duplicate", "fraudulent", "requested_by_customer",
  "product_not_received", "product_unacceptable",
]
const CATEGORIES = ["SaaS", "physical", "digital", "service", "subscription"]
const DISP_STATUSES = ["needs_response", "under_review", "won", "lost"]
const INV_STATUSES = ["draft", "open", "paid", "void", "uncollectible"]

function pick(arr: readonly string[], i: number, offset = 0): string {
  return arr[Math.abs((i * 7 + offset * 13 + 3) % arr.length)]
}

function fakeDate(i: number, base = 2024): string {
  const month = (i % 12) + 1
  const day = (i * 3 % 28) + 1
  const y = base + Math.floor(i / 40)
  return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

function fakeAmount(i: number, scale = 100): string {
  return ((((i * 37 + 17) % 999) + 1) * scale / 100).toFixed(2)
}

function fakeId(i: number, prefix = ""): string {
  const num = 1001 + i
  return prefix ? `${prefix}_${num}` : String(num)
}

// ─── Data generation ────────────────────────────────────────────────────────────

function generateTables(): TableSchema[] {
  return [
    {
      name: "customers",
      columns: ["id", "name", "email", "plan", "status", "created_at", "country"],
      rows: Array.from({ length: 80 }, (_, i) => [
        fakeId(i, "cus"),
        `${pick(NAMES, i)} ${pick(SURNAMES, i, 1)}`,
        `${pick(NAMES, i).toLowerCase()}.${pick(SURNAMES, i, 1).toLowerCase()}@${pick(DOMAINS, i, 2)}`,
        pick(PLANS, i, 3),
        pick(STATUSES, i, 4),
        fakeDate(i),
        pick(COUNTRIES, i, 5),
      ]),
    },
    {
      name: "orders",
      columns: ["id", "customer_id", "total", "currency", "status", "items", "created_at"],
      rows: Array.from({ length: 65 }, (_, i) => [
        fakeId(i, "ord"),
        fakeId(i % 80, "cus"),
        fakeAmount(i, 500),
        pick(CURRENCIES, i),
        pick(PAY_STATUSES, i, 1),
        String((i % 5) + 1),
        fakeDate(i),
      ]),
    },
    {
      name: "products",
      columns: ["id", "name", "price", "currency", "active", "category"],
      rows: Array.from({ length: 30 }, (_, i) => [
        fakeId(i, "prod"),
        `Product ${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26) || ""}`,
        fakeAmount(i, 200),
        pick(CURRENCIES, i),
        i % 5 === 0 ? "false" : "true",
        pick(CATEGORIES, i),
      ]),
    },
    {
      name: "invoices",
      columns: [
        "id", "customer_id", "number", "amount_due", "amount_paid",
        "tax", "status", "currency", "period_start", "period_end",
        "due_date", "created_at",
      ],
      rows: Array.from({ length: 90 }, (_, i) => [
        fakeId(i, "inv"),
        fakeId(i % 80, "cus"),
        `INV-${String(2024000 + i)}`,
        fakeAmount(i, 300),
        i % 4 === 0 ? "0.00" : fakeAmount(i, 300),
        fakeAmount(i, 30),
        pick(INV_STATUSES, i),
        pick(CURRENCIES, i),
        fakeDate(i),
        fakeDate(i + 30),
        fakeDate(i + 15),
        fakeDate(i),
      ]),
    },
    {
      name: "payments",
      columns: ["id", "order_id", "amount", "method", "status", "processed_at"],
      rows: Array.from({ length: 75 }, (_, i) => [
        fakeId(i, "pay"),
        fakeId(i % 65, "ord"),
        fakeAmount(i, 500),
        pick(PAY_METHODS, i),
        pick(PAY_STATUSES, i, 1),
        fakeDate(i),
      ]),
    },
    {
      name: "subscriptions",
      columns: ["id", "customer_id", "plan", "interval", "status", "amount", "current_period_end"],
      rows: Array.from({ length: 45 }, (_, i) => [
        fakeId(i, "sub"),
        fakeId(i % 80, "cus"),
        pick(PLANS, i),
        pick(SUB_INTERVALS, i),
        pick(STATUSES, i, 2),
        fakeAmount(i, 100),
        fakeDate(i + 30),
      ]),
    },
    {
      name: "events",
      columns: ["id", "type", "source", "livemode", "created_at"],
      rows: Array.from({ length: 100 }, (_, i) => [
        fakeId(i, "evt"),
        pick(EVT_TYPES, i),
        i % 3 === 0 ? "api" : "dashboard",
        i % 7 === 0 ? "false" : "true",
        fakeDate(i),
      ]),
    },
    {
      name: "charges",
      columns: ["id", "customer_id", "amount", "currency", "status", "disputed", "created_at"],
      rows: Array.from({ length: 85 }, (_, i) => [
        fakeId(i, "ch"),
        fakeId(i % 80, "cus"),
        fakeAmount(i, 400),
        pick(CURRENCIES, i),
        pick(PAY_STATUSES, i, 1),
        i % 12 === 0 ? "true" : "false",
        fakeDate(i),
      ]),
    },
    {
      name: "refunds",
      columns: ["id", "charge_id", "amount", "reason", "status", "created_at"],
      rows: Array.from({ length: 40 }, (_, i) => [
        fakeId(i, "re"),
        fakeId(i * 3 % 85, "ch"),
        fakeAmount(i, 200),
        pick(REASONS, i),
        i % 3 === 0 ? "pending" : "succeeded",
        fakeDate(i),
      ]),
    },
    {
      name: "disputes",
      columns: ["id", "charge_id", "amount", "reason", "status", "evidence_due", "created_at"],
      rows: Array.from({ length: 25 }, (_, i) => [
        fakeId(i, "dp"),
        fakeId(i * 4 % 85, "ch"),
        fakeAmount(i, 300),
        pick(REASONS, i),
        pick(DISP_STATUSES, i),
        fakeDate(i + 21),
        fakeDate(i),
      ]),
    },
  ]
}

// ─── Helpers ────────────────────────────────────────────────────────────────────

function computeColWidths(table: TableSchema): number[] {
  return table.columns.map((header, ci) => {
    let max = header.length
    for (const row of table.rows) {
      const len = (row[ci] ?? "").length
      if (len > max) max = len
    }
    return max + COL_CHAR_PAD * 2
  })
}

// ─── Scrollbar styles ───────────────────────────────────────────────────────────

const SCROLLBAR_CSS = `
.tui-scroll::-webkit-scrollbar { width: 6px; height: 6px; }
.tui-scroll::-webkit-scrollbar-track { background: transparent; }
.tui-scroll::-webkit-scrollbar-thumb { background: rgba(114,106,255,0.18); border-radius: 3px; }
.tui-scroll::-webkit-scrollbar-thumb:hover { background: rgba(114,106,255,0.35); }
.tui-scroll { scrollbar-width: thin; scrollbar-color: rgba(114,106,255,0.18) transparent; }
`

// ─── Component ──────────────────────────────────────────────────────────────────

type Props = { onExit: () => void }

export function DatabaseTUI({ onExit }: Props) {
  // ── State ───────────────────────────────────────────────────────────────────

  const [tables] = useState(generateTables)
  const [focus, setFocus] = useState<FocusPane>("left")
  const [selTable, setSelTable] = useState(0)
  const [loadedTable, setLoadedTable] = useState<number | null>(null)
  const [selRow, setSelRow] = useState(0)
  const [selCol, setSelCol] = useState(0)
  const [selAnchor, setSelAnchor] = useState<CellCoord | null>(null)
  const [rightScrollTop, setRightScrollTop] = useState(0)
  const [dataAreaHeight, setDataAreaHeight] = useState(0)

  // ── Refs ────────────────────────────────────────────────────────────────────

  const rootRef = useRef<HTMLDivElement>(null)
  const leftScrollRef = useRef<HTMLDivElement>(null)
  const rightScrollRef = useRef<HTMLDivElement>(null)
  const headerSyncRef = useRef<HTMLDivElement>(null)
  const chWidthRef = useRef(0)

  // ── Derived ─────────────────────────────────────────────────────────────────

  const loaded = loadedTable !== null ? tables[loadedTable] : null

  const colWidths = useMemo(
    () => (loaded ? computeColWidths(loaded) : []),
    [loaded],
  )

  const totalColWidthCh = useMemo(
    () => colWidths.reduce((s, w) => s + w, 0),
    [colWidths],
  )

  const activeRange: NormalizedRange | null = useMemo(
    () =>
      selAnchor && focus === "right"
        ? normalizeRange(selAnchor, { row: selRow, col: selCol })
        : null,
    [selAnchor, selRow, selCol, focus],
  )

  // ── Measure ch width once ───────────────────────────────────────────────────

  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const span = document.createElement("span")
    span.style.cssText =
      "position:absolute;visibility:hidden;font:inherit;white-space:pre;pointer-events:none"
    span.textContent = "0000000000"
    el.appendChild(span)
    chWidthRef.current = span.getBoundingClientRect().width / 10
    el.removeChild(span)
  }, [])

  // ── Track data area height for virtualization ───────────────────────────────

  useEffect(() => {
    const el = rightScrollRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setDataAreaHeight(entry.contentRect.height)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [loadedTable])

  // ── Auto-focus root on mount ────────────────────────────────────────────────

  useEffect(() => {
    rootRef.current?.focus()
  }, [])

  // ── Scroll helpers ──────────────────────────────────────────────────────────

  const ensureLeftVisible = useCallback((idx: number) => {
    const el = leftScrollRef.current
    if (!el) return
    const top = idx * ROW_HEIGHT
    const bot = top + ROW_HEIGHT
    if (top < el.scrollTop) el.scrollTop = top
    else if (bot > el.scrollTop + el.clientHeight) el.scrollTop = bot - el.clientHeight
  }, [])

  const ensureRightRowVisible = useCallback((row: number) => {
    const el = rightScrollRef.current
    if (!el) return
    const top = row * ROW_HEIGHT
    const bot = top + ROW_HEIGHT
    if (top < el.scrollTop) el.scrollTop = top
    else if (bot > el.scrollTop + el.clientHeight) el.scrollTop = bot - el.clientHeight
  }, [])

  const syncHeaderScroll = useCallback(() => {
    const el = rightScrollRef.current
    if (!el || !headerSyncRef.current) return
    headerSyncRef.current.style.transform = `translateX(-${el.scrollLeft}px)`
  }, [])

  const ensureRightColVisible = useCallback(
    (col: number) => {
      const el = rightScrollRef.current
      if (!el || !chWidthRef.current) return
      const chW = chWidthRef.current
      let left = 0
      for (let i = 0; i < col; i++) left += colWidths[i] * chW
      const right = left + colWidths[col] * chW
      if (left < el.scrollLeft) el.scrollLeft = left
      else if (right > el.scrollLeft + el.clientWidth)
        el.scrollLeft = right - el.clientWidth
      syncHeaderScroll()
    },
    [colWidths, syncHeaderScroll],
  )

  const getFirstVisibleRightRow = useCallback(() => {
    const el = rightScrollRef.current
    if (!el) return 0
    return Math.floor(el.scrollTop / ROW_HEIGHT)
  }, [])

  // ── Scroll event (right pane) ───────────────────────────────────────────────

  const handleRightScroll = useCallback(() => {
    const el = rightScrollRef.current
    if (!el) return
    setRightScrollTop(el.scrollTop)
    syncHeaderScroll()
  }, [syncHeaderScroll])

  // ── Load a table into the right pane ────────────────────────────────────────

  const loadTable = useCallback((idx: number) => {
    setLoadedTable(idx)
    setSelRow(0)
    setSelCol(0)
    setSelAnchor(null)
    setRightScrollTop(0)
    if (rightScrollRef.current) {
      rightScrollRef.current.scrollTop = 0
      rightScrollRef.current.scrollLeft = 0
    }
    if (headerSyncRef.current) {
      headerSyncRef.current.style.transform = "translateX(0px)"
    }
  }, [])

  // ── Mouse handlers ──────────────────────────────────────────────────────────

  const handleTableClick = useCallback(
    (idx: number) => {
      setSelTable(idx)
      setFocus("left")
      loadTable(idx)
    },
    [loadTable],
  )

  const handleCellClick = useCallback((row: number, col: number) => {
    setFocus("right")
    setSelRow(row)
    setSelCol(col)
    setSelAnchor(null)
  }, [])

  // ── Keyboard ────────────────────────────────────────────────────────────────

  // ── Copy selection to clipboard ──────────────────────────────────────────────

  const copySelection = useCallback(() => {
    if (!loaded) return
    const range = selAnchor
      ? normalizeRange(selAnchor, { row: selRow, col: selCol })
      : { minRow: selRow, maxRow: selRow, minCol: selCol, maxCol: selCol }
    const lines: string[] = []
    for (let r = range.minRow; r <= range.maxRow; r++) {
      const row = loaded.rows[r]
      if (!row) continue
      const cells: string[] = []
      for (let c = range.minCol; c <= range.maxCol; c++) {
        cells.push(row[c] ?? "")
      }
      lines.push(cells.join("\t"))
    }
    navigator.clipboard.writeText(lines.join("\n")).catch(() => {
      /* clipboard write may fail silently in some contexts */
    })
  }, [loaded, selAnchor, selRow, selCol])

  // ── Keyboard ────────────────────────────────────────────────────────────────

  const handleKeyDown = useCallback(
    (e: ReactKeyboardEvent) => {
      const key = e.key

      // ── Copy ──
      if (key === "c" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        if (focus === "right") copySelection()
        return
      }

      // ── Exit ──
      if (key === "Escape" || key === "q") {
        e.preventDefault()
        e.stopPropagation()
        onExit()
        return
      }

      // ── Left pane ──
      if (focus === "left") {
        if (key === "ArrowUp") {
          e.preventDefault()
          const next = Math.max(0, selTable - 1)
          setSelTable(next)
          ensureLeftVisible(next)
          return
        }
        if (key === "ArrowDown") {
          e.preventDefault()
          const next = Math.min(tables.length - 1, selTable + 1)
          setSelTable(next)
          ensureLeftVisible(next)
          return
        }
        if (key === "Enter") {
          e.preventDefault()
          loadTable(selTable)
          return
        }
        if (key === "ArrowRight") {
          e.preventDefault()
          if (loadedTable !== null && loaded) {
            setFocus("right")
            const firstVisible = getFirstVisibleRightRow()
            setSelRow(clamp(firstVisible, 0, loaded.rows.length - 1))
            setSelCol(0)
            setSelAnchor(null)
          }
          return
        }
        return
      }

      // ── Right pane ──
      if (!loaded) return

      const shifting = e.shiftKey
      const jumping = e.metaKey || e.ctrlKey
      const cursor: CellCoord = { row: selRow, col: selCol }
      const bounds = {
        maxRow: loaded.rows.length - 1,
        maxCol: loaded.columns.length - 1,
      }
      const isArrowKey =
        key === "ArrowUp" ||
        key === "ArrowDown" ||
        key === "ArrowLeft" ||
        key === "ArrowRight"

      // ── Cmd/Ctrl + Arrow → jump to edge of table ──
      if (jumping && isArrowKey) {
        e.preventDefault()
        setSelAnchor((prev) => getNextSelectionAnchor(prev, shifting, cursor))
        const target = getJumpTargetForArrow(key as ArrowKey, cursor, bounds)
        if (target.row !== selRow) {
          setSelRow(target.row)
          ensureRightRowVisible(target.row)
        }
        if (target.col !== selCol) {
          setSelCol(target.col)
          ensureRightColVisible(target.col)
        }
        return
      }

      if (key === "ArrowUp" || key === "ArrowDown") {
        e.preventDefault()
        setSelAnchor((prev) => getNextSelectionAnchor(prev, shifting, cursor))
        const target = getStepTargetForArrow(key as ArrowKey, cursor, bounds)
        setSelRow(target.row)
        ensureRightRowVisible(target.row)
        return
      }
      if (key === "ArrowLeft") {
        e.preventDefault()
        if (shifting) {
          if (selCol > 0) {
            setSelAnchor((prev) => getNextSelectionAnchor(prev, true, cursor))
            const target = getStepTargetForArrow("ArrowLeft", cursor, bounds)
            setSelCol(target.col)
            ensureRightColVisible(target.col)
          }
        } else {
          setSelAnchor(null)
          if (selCol === 0) {
            setFocus("left")
          } else {
            const target = getStepTargetForArrow("ArrowLeft", cursor, bounds)
            setSelCol(target.col)
            ensureRightColVisible(target.col)
          }
        }
        return
      }
      if (key === "ArrowRight") {
        e.preventDefault()
        if (shifting) {
          if (selCol < bounds.maxCol) {
            setSelAnchor((prev) => getNextSelectionAnchor(prev, true, cursor))
            const target = getStepTargetForArrow("ArrowRight", cursor, bounds)
            setSelCol(target.col)
            ensureRightColVisible(target.col)
          }
        } else {
          setSelAnchor(null)
          if (selCol < bounds.maxCol) {
            const target = getStepTargetForArrow("ArrowRight", cursor, bounds)
            setSelCol(target.col)
            ensureRightColVisible(target.col)
          }
        }
        return
      }
    },
    [
      focus, selTable, selRow, selCol,
      tables.length, loaded, loadedTable,
      ensureLeftVisible, ensureRightRowVisible, ensureRightColVisible,
      getFirstVisibleRightRow, loadTable, onExit, copySelection,
    ],
  )

  // ── Virtual rows for right pane ─────────────────────────────────────────────

  const { visibleStart, visibleEnd, topPad, bottomPad } = useMemo(() => {
    if (!loaded)
      return { visibleStart: 0, visibleEnd: -1, topPad: 0, bottomPad: 0 }
    const total = loaded.rows.length
    const start = Math.max(
      0,
      Math.floor(rightScrollTop / ROW_HEIGHT) - VIRTUAL_BUFFER,
    )
    const end = Math.min(
      total - 1,
      Math.ceil((rightScrollTop + dataAreaHeight) / ROW_HEIGHT) + VIRTUAL_BUFFER,
    )
    return {
      visibleStart: start,
      visibleEnd: end,
      topPad: start * ROW_HEIGHT,
      bottomPad: Math.max(0, (total - end - 1) * ROW_HEIGHT),
    }
  }, [loaded, rightScrollTop, dataAreaHeight])

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div
      ref={rootRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onClick={() => rootRef.current?.focus()}
      className="flex h-full w-full flex-col outline-none font-mono select-text"
      style={{ backgroundColor: T.bg, color: T.text }}
    >
      <style>{SCROLLBAR_CSS}</style>

      {/* ── Split panes ───────────────────────────────────────────────────── */}
      <div className="flex flex-1 overflow-hidden">
        {/* ── Left pane ── */}
        <div
          className="flex flex-col shrink-0"
          style={{
            width: 200,
            borderRight: `1px solid ${focus === "left" ? T.borderFocus : T.border}`,
          }}
        >
          {/* table list */}
          <div
            ref={leftScrollRef}
            className="flex-1 overflow-y-auto tui-scroll"
            style={{ backgroundColor: T.paneBg }}
          >
            {tables.map((table, i) => {
              const isSelected = i === selTable
              const isLoaded = i === loadedTable
              const isFocused = focus === "left" && isSelected
              return (
                <div
                  key={table.name}
                  onClick={() => handleTableClick(i)}
                  className="flex items-center cursor-pointer"
                  style={{
                    height: ROW_HEIGHT,
                    paddingLeft: 8,
                    paddingRight: 8,
                    backgroundColor: getSidebarRowBackground({
                      isFocused,
                      isSelected,
                      rowSelectedFocus: T.rowSelectedFocus,
                      rowSelected: T.rowSelected,
                    }),
                  }}
                  onMouseEnter={(e) => {
                    if (!isFocused && !isSelected)
                      e.currentTarget.style.backgroundColor = T.rowHover
                  }}
                  onMouseLeave={(e) => {
                    if (!isFocused && !isSelected)
                      e.currentTarget.style.backgroundColor = "transparent"
                  }}
                >
                  <span
                    className="w-4 shrink-0 text-center text-[0.8em]"
                    style={{
                      color: getSidebarIndicatorColor({
                        isLoaded,
                        isFocused,
                        indicator: T.indicator,
                        indicatorDim: T.indicatorDim,
                      }),
                    }}
                  >
                    {isLoaded ? "●" : isFocused ? "▸" : " "}
                  </span>
                  <span
                    className="flex-1 truncate pl-1"
                    style={{
                      color: isFocused ? T.textBright : T.text,
                      fontWeight: isLoaded ? 600 : 400,
                    }}
                  >
                    {table.name}
                  </span>
                  <span
                    className="text-[0.75em] ml-2 shrink-0 tabular-nums"
                    style={{ color: T.textDim }}
                  >
                    {table.rows.length}
                  </span>
                </div>
              )
            })}
          </div>
        </div>

        {/* ── Right pane ── */}
        <div
          className="flex flex-1 flex-col overflow-hidden"
          style={{ backgroundColor: T.paneBg }}
        >
          {loaded ? (
            <>
              {/* column headers (synced horizontally with data) */}
              <div
                className="shrink-0 overflow-hidden"
                style={{
                  height: ROW_HEIGHT,
                  borderBottom: `1px solid ${T.border}`,
                  backgroundColor: T.headerBg,
                }}
              >
                <div
                  ref={headerSyncRef}
                  className="whitespace-nowrap"
                  style={{ height: ROW_HEIGHT }}
                >
                  {loaded.columns.map((col, ci) => (
                    <span
                      key={ci}
                      className="inline-flex items-center"
                      style={{
                        width: `${colWidths[ci]}ch`,
                        height: ROW_HEIGHT,
                        paddingLeft: `${COL_CHAR_PAD}ch`,
                        paddingRight: `${COL_CHAR_PAD}ch`,
                        color: T.textMuted,
                        fontWeight: 600,
                        backgroundColor: getHeaderCellBackground({
                          isFocusedPane: focus === "right",
                          isSelectedCol: ci === selCol,
                          headerCellSelected: T.headerCellSelected,
                        }),
                        borderRight: getColumnBorder({
                          index: ci,
                          lastIndex: loaded.columns.length - 1,
                          borderColor: T.border,
                        }),
                        boxSizing: "border-box",
                      }}
                    >
                      <span className="truncate">{col}</span>
                    </span>
                  ))}
                </div>
              </div>

              {/* data rows (virtualized, scrollable) */}
              <div
                ref={rightScrollRef}
                className="flex-1 overflow-auto tui-scroll"
                onScroll={handleRightScroll}
              >
                <div style={{ minWidth: `${totalColWidthCh}ch` }}>
                  {topPad > 0 && <div style={{ height: topPad }} />}
                  {visibleEnd >= visibleStart &&
                    Array.from(
                      { length: visibleEnd - visibleStart + 1 },
                      (_, vi) => {
                        const rowIdx = visibleStart + vi
                        const row = loaded.rows[rowIdx]
                        if (!row) return null
                        const isCursorRow = rowIdx === selRow && focus === "right"
                        const rowInRange = activeRange
                          ? rowIdx >= activeRange.minRow && rowIdx <= activeRange.maxRow
                          : false
                        return (
                          <div
                            key={rowIdx}
                            className="whitespace-nowrap"
                            style={{
                              height: ROW_HEIGHT,
                              backgroundColor: getDataRowBackground({
                                isCursorRow,
                                hasActiveRange: Boolean(activeRange),
                                rowSelected: T.rowSelected,
                              }),
                            }}
                            onMouseEnter={(e) => {
                              if (!(isCursorRow && !activeRange))
                                e.currentTarget.style.backgroundColor =
                                  T.rowHover
                            }}
                            onMouseLeave={(e) => {
                              if (!(isCursorRow && !activeRange))
                                e.currentTarget.style.backgroundColor =
                                  "transparent"
                            }}
                          >
                            {row.map((cell, ci) => {
                              const isCursor =
                                isCursorRow && ci === selCol
                              const inRange =
                                rowInRange &&
                                isCellInRange(rowIdx, ci, activeRange)
                              const cellVisuals = getDataCellVisuals({
                                isCursor,
                                inRange,
                                textBright: T.textBright,
                                text: T.text,
                                cellSelectedFocus: T.cellSelectedFocus,
                                rangeSelected: T.rangeSelected,
                              })
                              return (
                                <span
                                  key={ci}
                                  className="inline-flex items-center cursor-default"
                                  style={{
                                    width: `${colWidths[ci]}ch`,
                                    height: ROW_HEIGHT,
                                    paddingLeft: `${COL_CHAR_PAD}ch`,
                                    paddingRight: `${COL_CHAR_PAD}ch`,
                                    color: cellVisuals.color,
                                    backgroundColor: cellVisuals.backgroundColor,
                                    borderRight: getColumnBorder({
                                      index: ci,
                                      lastIndex: loaded.columns.length - 1,
                                      borderColor: T.border,
                                    }),
                                    boxSizing: "border-box",
                                  }}
                                  onClick={() =>
                                    handleCellClick(rowIdx, ci)
                                  }
                                >
                                  <span className="truncate">{cell}</span>
                                </span>
                              )
                            })}
                          </div>
                        )
                      },
                    )}
                  {bottomPad > 0 && <div style={{ height: bottomPad }} />}
                </div>
              </div>
            </>
          ) : (
            /* ── Empty state ── */
            <div className="flex flex-1 items-center justify-center">
              <span style={{ color: T.textDim }}>
                select a table and press <span style={{ color: T.kbdText }}>enter</span>
              </span>
            </div>
          )}
        </div>
      </div>

      {/* ── Status bar ────────────────────────────────────────────────────── */}
      <div
        className="flex items-center justify-between px-3 shrink-0 text-[0.75em]"
        style={{
          height: STATUS_BAR_HEIGHT,
          backgroundColor: T.statusBg,
          borderTop: `1px solid ${T.border}`,
        }}
      >
        <div className="flex items-center gap-4">
          <span>
            <span style={{ color: T.kbdText }}>↑↓</span>
            <span style={{ color: T.textDim }}>{" "}navigate</span>
          </span>
          <span>
            <span style={{ color: T.kbdText }}>◂▸</span>
            <span style={{ color: T.textDim }}>{" "}{focus === "right" ? "col/pane" : "pane"}</span>
          </span>
          <span>
            <span style={{ color: T.kbdText }}>↵</span>
            <span style={{ color: T.textDim }}>{" "}select</span>
          </span>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onExit()
          }}
          className="transition-colors hover:opacity-80"
          style={{ color: T.textDim }}
        >
          <span style={{ color: T.kbdText }}>esc</span>{" "}exit database explorer
        </button>
      </div>
    </div>
  )
}
