"use client"

import {
  useState,
  useEffect,
  useCallback,
  useRef,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type UIEvent as ReactUIEvent,
} from "react"
import { DatabaseTUI } from "./database-tui"
import {
  BlockCaret,
  CopyFeedbackIcon,
  TerminalCaret,
} from "./terminal/terminal-visual-atoms"
import { KNOWN_UNIX_COMMANDS } from "@/lib/unix-commands"
import {
  getPsqlConnectionTarget,
  parsePsqlConnectionFromCommand,
  validatePsqlConnectionString,
} from "@/lib/terminal/psql-connection"
import {
  deleteBackwardCharacter,
  deleteBackwardWord,
  deleteForwardCharacter,
  deleteForwardWord,
  deleteSelection,
  getSelectionRange,
  hasSelection,
  insertTextAtCaret,
  replaceSelection,
  type TerminalBuffer,
} from "@/lib/terminal/terminal-buffer-utils"
import {
  useTypingPhaseMachine,
  type IntroLine,
  type OverlayScene,
  type TypingPhase as Phase,
} from "@/lib/terminal/use-typing-phase-machine"
import { UI_COLORS, UI_TIMINGS } from "@/lib/ui-theme-tokens"

const LINES: readonly IntroLine[] = [
  { type: "heading", text: "Sync Stripe data into Postgres" },
  { type: "blank", text: "" },
  { type: "comment", text: "# Quickstart" },
  { type: "prompt", text: "$ npx @stripe/sync-engine" },
  { type: "blank", text: "" },
  { type: "comment", text: "# Supabase" },
  { type: "prompt", text: "$ npx @stripe/sync-engine supabase install" },
  { type: "blank", text: "" },
  { type: "comment", text: "# Query Stripe" },
]

const PSQL_COMMAND = "psql postgresql://stripe:data@localhost:55432/main"
const PSQL_LINE = `$ ${PSQL_COMMAND}`
const PSQL_HINT_COMMAND = "psql stripe:data@localhost:55432/main"
const COPY_FEEDBACK_MS = UI_TIMINGS.copyFeedbackMs

const UNKNOWN_COMMAND_ERRORS = [
  "error: this shell does theater, not execution",
  "error: command looked cool, but this terminal is strictly decorative",
  "error: denied by the Council of Fake Shells",
  "error: nice try - this prompt is a prop",
  "error: simulation mode enabled; side effects disabled",
  "error: that command deserves a real tty",
  "error: no subprocesses were harmed in this demo",
  "error: this is terminal cosplay, not production compute",
  "error: execution unavailable in this universe",
  "error: command rejected by the imaginary kernel",
]

// Natural typing speed with spring-like variation
function getTypeDelay(): number {
  const base = 38
  const jitter = Math.random() * 50 - 15
  // Occasionally a longer pause (simulating finger repositioning)
  if (Math.random() < 0.08) return base + 120 + jitter
  return base + jitter
}

function getDeleteDelay(): number {
  return 22 + Math.random() * 18
}

const FINAL_STATIC_LINES = LINES.map((line) => (line.type === "blank" ? "" : line.text))

function keepPromptCommandWithFirstArgument(text: string): string {
  if (!text.startsWith("$ ")) return text

  const promptBody = text.slice(2)
  const firstSpaceIndex = promptBody.indexOf(" ")
  if (firstSpaceIndex === -1) return text

  return `$ ${promptBody.slice(0, firstSpaceIndex)}\u00A0${promptBody.slice(firstSpaceIndex + 1)}`
}

type WindowRect = {
  top: number
  left: number
  width: number
  height: number
  radius: number
}

type OutputSegment = { text: string; color: string }
type CommandOutputLine = string | OutputSegment[]

type TerminalHistoryEntry = {
  command: string
  output: CommandOutputLine[]
}

type CommandExecutionResult = {
  clearScreen: boolean
  openTui: boolean
  output: CommandOutputLine[]
}

type CommandLayout = {
  lines: string[]
  starts: number[]
}

type ShellTokenKind =
  | "whitespace"
  | "command"
  | "flag"
  | "string"
  | "operator"
  | "variable"
  | "comment"
  | "word"

type ShellToken = {
  kind: ShellTokenKind
  value: string
}

const SHELL_OPERATOR_TOKENS = ["&&", "||", ">>", "<<", "|", ";", ">", "<", "(", ")"]
const SHELL_COMMAND_BOUNDARY_OPERATORS = new Set(["|", "||", "&&", ";", "("])

const SHELL_TOKEN_STYLES: Record<ShellTokenKind, CSSProperties> = {
  whitespace: { color: "#d9d6ff" },
  command: { color: UI_COLORS.accentSoft, fontWeight: 600 },
  flag: { color: "#9cd9ff" },
  string: { color: "#b8f1be" },
  operator: { color: "#bca8ff" },
  variable: { color: "#ffd89a" },
  comment: { color: "#8782bf" },
  word: { color: "#d9d6ff" },
}

// ── Terminal output palette (intentionally small) ─────────────
const C = {
  text:    "#d9d6ff",   // default output
  bright:  "#f1f0ff",   // emphasis
  dim:     "#8782bf",   // secondary / muted
  error:   "#f2a5b6",   // errors
  dir:     "#a5d8ff",   // directories in ls (sole accent)
} as const

function getShellResponse(command: string): CommandOutputLine[] {
  const trimmedCommand = command.trim()
  if (trimmedCommand.length === 0) return []

  // Valid psql is handled by executeCommand (opens the TUI) — only
  // reach here when the connection string is invalid.
  const connectionTarget = getPsqlConnectionTarget(trimmedCommand)
  if (connectionTarget !== null) {
    const validationError = validatePsqlConnectionString(connectionTarget)
    if (validationError === null) {
      // Should not reach here — executeCommand intercepts valid psql
      return []
    }
    return [
      [{ text: validationError, color: C.error }],
      [
        { text: "Try this: ", color: C.dim },
        { text: PSQL_HINT_COMMAND, color: C.bright },
      ],
    ]
  }

  const firstToken = trimmedCommand.split(/\s/)[0].toLowerCase()

  // ── echo: actually works (with editorial commentary) ──────
  if (firstToken === "echo") {
    const echoArgs = trimmedCommand.slice(5)
    let text = echoArgs.trim()
    if (
      (text.startsWith('"') && text.endsWith('"')) ||
      (text.startsWith("'") && text.endsWith("'"))
    ) {
      text = text.slice(1, -1)
    }
    if (text.length === 0) return [""]
    const followups = [
      "  (that's about as real as this terminal gets)",
      "  (don't get used to it — echo is where the magic ends)",
      "  (impressive, right? now try something harder)",
      "  (the council of fake shells approved this one)",
    ]
    return [
      [{ text, color: C.text }],
      [{ text: followups[Math.floor(Math.random() * followups.length)], color: C.dim }],
    ]
  }

  // ── ls: colored directory listing ─────────────────────────
  if (firstToken === "ls") {
    const W = 21 // column width
    const p = (s: string) => s.padEnd(W)
    return [
      [
        { text: p(".env.example"), color: C.text },
        { text: p("package.json"), color: C.text },
        { text: "README.md", color: C.text },
      ],
      [
        { text: p("stripe-sync.toml"), color: C.text },
        { text: p("tsconfig.json"), color: C.text },
        { text: "schema/", color: C.dir },
      ],
      [
        { text: p("migrations/"), color: C.dir },
        { text: p("node_modules/"), color: C.dir },
        { text: ".git/", color: C.dir },
      ],
      [{ text: ".gitignore", color: C.text }],
    ]
  }

  // ── help: colored command reference ────────────────────────
  if (firstToken === "help") {
    return [
      [{ text: "available commands:", color: C.text }],
      [
        { text: "  ", color: C.text },
        { text: "clear", color: C.bright },
        { text: "    clear the terminal screen", color: C.dim },
      ],
      [
        { text: "  ", color: C.text },
        { text: "psql", color: C.bright },
        { text: "     connect to Stripe-synced Postgres", color: C.dim },
      ],
    ]
  }

  // ── whoami ──────────────────────────────────────────────────
  if (firstToken === "whoami") {
    return [[{ text: "root", color: C.text }]]
  }

  if (KNOWN_UNIX_COMMANDS.has(firstToken)) {
    return [
      UNKNOWN_COMMAND_ERRORS[Math.floor(Math.random() * UNKNOWN_COMMAND_ERRORS.length)],
    ]
  }

  return [
    `error: ${firstToken}: command not found`,
  ]
}

function executeCommand(command: string): CommandExecutionResult {
  if (command.trim().toLowerCase() === "clear") {
    return { clearScreen: true, openTui: false, output: [] }
  }

  // Valid psql connection → open the database TUI
  const connectionTarget = getPsqlConnectionTarget(command)
  if (connectionTarget !== null) {
    const validationError = validatePsqlConnectionString(connectionTarget)
    if (validationError === null) {
      return { clearScreen: false, openTui: true, output: [] }
    }
  }

  return { clearScreen: false, openTui: false, output: getShellResponse(command) }
}

function getPreviousWordStart(command: string, caretIndex: number): number {
  let index = caretIndex

  while (index > 0 && /\s/.test(command[index - 1])) {
    index -= 1
  }
  while (index > 0 && !/\s/.test(command[index - 1])) {
    index -= 1
  }

  return index
}

function getCommandLayout(command: string): CommandLayout {
  const lines = command.split("\n")
  const starts: number[] = []
  let index = 0

  for (const line of lines) {
    starts.push(index)
    index += line.length + 1
  }

  return { lines, starts }
}

function getCaretLocation(layout: CommandLayout, caretIndex: number): { lineIndex: number; column: number } {
  const lastLineIndex = layout.lines.length - 1
  const maxCaretIndex = layout.starts[lastLineIndex] + layout.lines[lastLineIndex].length
  const clampedCaretIndex = Math.min(Math.max(caretIndex, 0), maxCaretIndex)

  let lineIndex = 0
  for (let i = layout.starts.length - 1; i >= 0; i -= 1) {
    if (clampedCaretIndex >= layout.starts[i]) {
      lineIndex = i
      break
    }
  }

  const lineStart = layout.starts[lineIndex]
  const lineLength = layout.lines[lineIndex].length
  const column = Math.min(clampedCaretIndex - lineStart, lineLength)

  return { lineIndex, column }
}

function getCurrentLineBounds(command: string, caretIndex: number): { start: number; end: number } {
  const layout = getCommandLayout(command)
  const { lineIndex } = getCaretLocation(layout, caretIndex)
  const start = layout.starts[lineIndex]
  const end = start + layout.lines[lineIndex].length

  return { start, end }
}

function getShellOperatorAt(line: string, index: number): string | null {
  for (const operator of SHELL_OPERATOR_TOKENS) {
    if (line.startsWith(operator, index)) {
      return operator
    }
  }
  return null
}

function tokenizeShellLine(line: string): ShellToken[] {
  if (line.length === 0) return []

  const tokens: ShellToken[] = []
  let index = 0
  let sawCommand = false

  while (index < line.length) {
    const char = line[index]

    if (/\s/.test(char)) {
      const start = index
      while (index < line.length && /\s/.test(line[index])) {
        index += 1
      }
      tokens.push({ kind: "whitespace", value: line.slice(start, index) })
      continue
    }

    if (char === "#" && (index === 0 || /\s/.test(line[index - 1]))) {
      tokens.push({ kind: "comment", value: line.slice(index) })
      break
    }

    const operator = getShellOperatorAt(line, index)
    if (operator) {
      tokens.push({ kind: "operator", value: operator })
      index += operator.length
      if (SHELL_COMMAND_BOUNDARY_OPERATORS.has(operator)) {
        sawCommand = false
      }
      continue
    }

    if (char === "'" || char === "\"" || char === "`") {
      const quote = char
      const start = index
      index += 1
      while (index < line.length) {
        const current = line[index]
        if ((quote === "\"" || quote === "`") && current === "\\" && index + 1 < line.length) {
          index += 2
          continue
        }
        index += 1
        if (current === quote) break
      }
      tokens.push({ kind: "string", value: line.slice(start, index) })
      continue
    }

    if (char === "$") {
      const start = index
      index += 1

      if (line[index] === "{") {
        index += 1
        while (index < line.length && line[index] !== "}") {
          index += 1
        }
        if (index < line.length) index += 1
      } else if (index < line.length && /[A-Za-z_]/.test(line[index])) {
        while (index < line.length && /[A-Za-z0-9_]/.test(line[index])) {
          index += 1
        }
      } else if (index < line.length && /[0-9@*#?$!-]/.test(line[index])) {
        index += 1
      }

      tokens.push({ kind: "variable", value: line.slice(start, index) })
      continue
    }

    const start = index
    while (index < line.length) {
      const current = line[index]
      if (/\s/.test(current)) break
      if (getShellOperatorAt(line, index)) break
      if (current === "$" || current === "'" || current === "\"" || current === "`") break
      if (current === "#" && index > start && /\s/.test(line[index - 1])) break
      index += 1
    }

    const word = line.slice(start, index)
    if (word.length === 0) {
      index += 1
      continue
    }

    if (/^[_A-Za-z][_A-Za-z0-9]*=.*/.test(word)) {
      tokens.push({ kind: "variable", value: word })
      continue
    }

    if (!sawCommand) {
      tokens.push({ kind: "command", value: word })
      sawCommand = true
      continue
    }

    if (/^-{1,2}[A-Za-z0-9][\w-]*$/.test(word)) {
      tokens.push({ kind: "flag", value: word })
      continue
    }

    tokens.push({ kind: "word", value: word })
  }

  return tokens
}

function renderHighlightedShellLine(
  line: string,
  caretColumn?: number,
  cursorVisible?: boolean,
  selectionStartCol?: number,
  selectionEndCol?: number,
): ReactNode[] {
  const tokens = tokenizeShellLine(line)
  const hasCaret = typeof caretColumn === "number"
  const hasSelection =
    typeof selectionStartCol === "number" &&
    typeof selectionEndCol === "number" &&
    selectionStartCol < selectionEndCol

  // Build a per-character token style map
  const charStyles: CSSProperties[] = []
  for (const token of tokens) {
    const style = SHELL_TOKEN_STYLES[token.kind]
    for (let i = 0; i < token.value.length; i++) {
      charStyles.push(style)
    }
  }

  // Group consecutive characters with identical visual properties
  type Segment = { text: string; style: CSSProperties; selected: boolean; startCol: number }
  const segments: Segment[] = []

  for (let i = 0; i < line.length; i++) {
    const isSelected = hasSelection && i >= selectionStartCol! && i < selectionEndCol!
    const style = charStyles[i] ?? SHELL_TOKEN_STYLES.word
    const last = segments.length > 0 ? segments[segments.length - 1] : null

    if (last && last.style === style && last.selected === isSelected) {
      last.text += line[i]
    } else {
      segments.push({ text: line[i], style, selected: isSelected, startCol: i })
    }
  }

  // Render segments, splitting at the caret position when needed
  const nodes: ReactNode[] = []
  let caretRendered = !hasCaret
  const SELECTION_BG = "rgba(129, 121, 255, 0.35)"

  for (let s = 0; s < segments.length; s++) {
    const seg = segments[s]
    const segEnd = seg.startCol + seg.text.length
    const segStyle: CSSProperties = seg.selected
      ? { ...seg.style, backgroundColor: SELECTION_BG }
      : seg.style

    if (
      hasCaret &&
      !caretRendered &&
      caretColumn! >= seg.startCol &&
      caretColumn! <= segEnd
    ) {
      const splitIdx = caretColumn! - seg.startCol
      const before = seg.text.slice(0, splitIdx)
      const after = seg.text.slice(splitIdx)

      if (before.length > 0) {
        nodes.push(
          <span key={`seg-${s}-before`} style={segStyle}>
            {before}
          </span>,
        )
      }

      nodes.push(
        <TerminalCaret key={`seg-${s}-caret`} visible={Boolean(cursorVisible)} />,
      )
      caretRendered = true

      if (after.length > 0) {
        nodes.push(
          <span key={`seg-${s}-after`} style={segStyle}>
            {after}
          </span>,
        )
      }
    } else {
      nodes.push(
        <span key={`seg-${s}`} style={segStyle}>
          {seg.text}
        </span>,
      )
    }
  }

  if (hasCaret && !caretRendered) {
    nodes.push(<TerminalCaret key="line-tail-caret" visible={Boolean(cursorVisible)} />)
  }

  return nodes
}

function moveCaretVertically(
  command: string,
  caretIndex: number,
  direction: -1 | 1,
  preferredColumn: number | null,
): { caretIndex: number; preferredColumn: number } {
  const layout = getCommandLayout(command)
  const { lineIndex, column } = getCaretLocation(layout, caretIndex)
  const targetLineIndex = lineIndex + direction
  const stickyColumn = preferredColumn ?? column

  if (targetLineIndex < 0 || targetLineIndex >= layout.lines.length) {
    return {
      caretIndex,
      preferredColumn: stickyColumn,
    }
  }

  const targetLineStart = layout.starts[targetLineIndex]
  const targetLineLength = layout.lines[targetLineIndex].length
  const nextCaretIndex = targetLineStart + Math.min(stickyColumn, targetLineLength)

  return {
    caretIndex: nextCaretIndex,
    preferredColumn: stickyColumn,
  }
}

function isCommandIncomplete(command: string): boolean {
  let inSingleQuote = false
  let inDoubleQuote = false
  let inBacktick = false
  let escaped = false
  let openParens = 0
  let openBrackets = 0
  let openBraces = 0

  for (const character of command) {
    if (escaped) {
      escaped = false
      continue
    }

    if (!inSingleQuote && character === "\\") {
      escaped = true
      continue
    }

    if (inSingleQuote) {
      if (character === "'") inSingleQuote = false
      continue
    }

    if (inDoubleQuote) {
      if (character === "\"") inDoubleQuote = false
      continue
    }

    if (inBacktick) {
      if (character === "`") inBacktick = false
      continue
    }

    if (character === "'") {
      inSingleQuote = true
      continue
    }
    if (character === "\"") {
      inDoubleQuote = true
      continue
    }
    if (character === "`") {
      inBacktick = true
      continue
    }

    if (character === "(") openParens += 1
    else if (character === ")") openParens = Math.max(0, openParens - 1)
    else if (character === "[") openBrackets += 1
    else if (character === "]") openBrackets = Math.max(0, openBrackets - 1)
    else if (character === "{") openBraces += 1
    else if (character === "}") openBraces = Math.max(0, openBraces - 1)
  }

  if (escaped || inSingleQuote || inDoubleQuote || inBacktick) return true
  if (openParens > 0 || openBrackets > 0 || openBraces > 0) return true

  return /(\|\||&&|\|)\s*$/.test(command)
}

function getNextWordEnd(command: string, caretIndex: number): number {
  let index = caretIndex

  while (index < command.length && /\s/.test(command[index])) {
    index += 1
  }
  while (index < command.length && !/\s/.test(command[index])) {
    index += 1
  }

  return index
}

const OPEN_MORPH_MS = UI_TIMINGS.openMorphMs
const CLOSE_MORPH_MS = UI_TIMINGS.closeMorphMs
const BACKDROP_FADE_MS = UI_TIMINGS.backdropFadeMs

function getCenteredWindowRect(): WindowRect {
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  const compact = viewportWidth < 768

  const width = compact
    ? Math.min(viewportWidth * 0.9, 900)
    : Math.min(viewportWidth * 0.82, 980)
  const height = compact
    ? Math.min(viewportHeight * 0.75, 600)
    : Math.min(viewportHeight * 0.74, 620)

  return {
    top: (viewportHeight - height) / 2,
    left: (viewportWidth - width) / 2,
    width,
    height,
    radius: 18,
  }
}

export function Terminal() {
  const [completedLines, setCompletedLines] = useState<string[]>([])
  const [currentLineText, setCurrentLineText] = useState("")
  const [psqlText, setPsqlText] = useState("")
  const [cursorOn, setCursorOn] = useState(true)
  const [phase, setPhase] = useState<Phase>({ kind: "typing-lines", lineIndex: 0, charIndex: 0 })
  const [scene, setScene] = useState<OverlayScene>("idle")
  const [windowRect, setWindowRect] = useState<WindowRect | null>(null)
  const [backdropVisible, setBackdropVisible] = useState(false)
  const [windowContentVisible, setWindowContentVisible] = useState(false)
  const [isSmallViewport, setIsSmallViewport] = useState(false)
  const [enterAnim, setEnterAnim] = useState<"idle" | "pressed" | "bounce" | "collapse">("idle")
  const [enterHintActive, setEnterHintActive] = useState(false)
  const [enterHintKey, setEnterHintKey] = useState(0)
  const [interactiveHistory, setInteractiveHistory] = useState<TerminalHistoryEntry[]>([])
  const [terminalBuffer, setTerminalBuffer] = useState<TerminalBuffer>({
    command: PSQL_COMMAND,
    caretIndex: PSQL_COMMAND.length,
  })
  const [historyNavigationIndex, setHistoryNavigationIndex] = useState<number | null>(null)
  const [historyDraftBuffer, setHistoryDraftBuffer] = useState<TerminalBuffer | null>(null)
  const [isScrollPinnedToBottom, setIsScrollPinnedToBottom] = useState(true)
  const [tuiActive, setTuiActive] = useState(false)
  const [selectionAnchor, setSelectionAnchor] = useState<number | null>(null)

  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const morphTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const contentRevealTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const keyPressTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const enterHintTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const psqlRowRef = useRef<HTMLButtonElement | null>(null)
  const terminalContainerRef = useRef<HTMLDivElement | null>(null)
  const terminalViewportRef = useRef<HTMLDivElement | null>(null)
  const terminalInputRef = useRef<HTMLDivElement | null>(null)
  const preferredColumnRef = useRef<number | null>(null)

  const resetHistoryNavigation = useCallback(() => {
    setHistoryNavigationIndex(null)
    setHistoryDraftBuffer(null)
  }, [])

  const clearTypingTimeout = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
  }, [])

  const clearSceneTimers = useCallback(() => {
    if (morphTimeoutRef.current) {
      clearTimeout(morphTimeoutRef.current)
      morphTimeoutRef.current = null
    }
    if (contentRevealTimeoutRef.current) {
      clearTimeout(contentRevealTimeoutRef.current)
      contentRevealTimeoutRef.current = null
    }
    if (keyPressTimeoutRef.current) {
      clearTimeout(keyPressTimeoutRef.current)
      keyPressTimeoutRef.current = null
    }
  }, [])

  const clearEnterHintTimer = useCallback(() => {
    if (enterHintTimeoutRef.current) {
      clearTimeout(enterHintTimeoutRef.current)
      enterHintTimeoutRef.current = null
    }
  }, [])

  const triggerEnterHint = useCallback(() => {
    clearEnterHintTimer()
    setEnterHintKey((key) => key + 1)
    setEnterHintActive(true)
    enterHintTimeoutRef.current = setTimeout(() => {
      setEnterHintActive(false)
      enterHintTimeoutRef.current = null
    }, UI_TIMINGS.enterHintMs)
  }, [clearEnterHintTimer])

  const resetInteractiveTerminal = useCallback(() => {
    setInteractiveHistory([])
    resetHistoryNavigation()
    setSelectionAnchor(null)
    setTerminalBuffer({
      command: PSQL_COMMAND,
      caretIndex: PSQL_COMMAND.length,
    })
    setIsScrollPinnedToBottom(true)
  }, [resetHistoryNavigation])

  // Blinking cursor
  useEffect(() => {
    const interval = setInterval(() => {
      setCursorOn((prev) => !prev)
    }, 530)
    return () => clearInterval(interval)
  }, [])

  const scheduleNext = useCallback((fn: () => void, delay: number) => {
    clearTypingTimeout()
    timeoutRef.current = setTimeout(fn, delay)
  }, [clearTypingTimeout])

  useEffect(() => {
    return () => {
      clearTypingTimeout()
      clearSceneTimers()
      clearEnterHintTimer()
    }
  }, [clearTypingTimeout, clearSceneTimers, clearEnterHintTimer])

  const cursorVisible = cursorOn
  const selectionStart = selectionAnchor !== null ? Math.min(selectionAnchor, terminalBuffer.caretIndex) : undefined
  const selectionEnd = selectionAnchor !== null ? Math.max(selectionAnchor, terminalBuffer.caretIndex) : undefined
  const isTypingStaticLines = scene === "idle" && phase.kind === "typing-lines"
  const isArmed = scene === "armed"
  const isOverlayActive = scene === "opening" || scene === "open" || scene === "closing"
  const triggerReady = !isTypingStaticLines && psqlText.length > 0 && scene === "idle"

  useTypingPhaseMachine({
    scene,
    phase,
    lines: LINES,
    psqlLine: PSQL_LINE,
    scheduleNext,
    getTypeDelay,
    getDeleteDelay,
    setPhase,
    setCompletedLines,
    setCurrentLineText,
    setPsqlText,
  })

  const freezeTypingForEasterEgg = useCallback(() => {
    clearTypingTimeout()
    setPsqlText(PSQL_LINE)
  }, [clearTypingTimeout])

  const skipToArmedState = useCallback(() => {
    clearTypingTimeout()
    clearSceneTimers()
    setCurrentLineText("")
    setCompletedLines(FINAL_STATIC_LINES)
    setPsqlText(PSQL_LINE)
    setEnterAnim("idle")
    setBackdropVisible(false)
    setWindowContentVisible(false)
    setWindowRect(null)
    setPhase({ kind: "pause-after-type" })
    setScene("armed")
  }, [clearTypingTimeout, clearSceneTimers])

  const restartPsqlLoop = useCallback(() => {
    clearTypingTimeout()
    clearSceneTimers()
    setEnterAnim("idle")
    setBackdropVisible(false)
    setWindowContentVisible(false)
    setWindowRect(null)
    setScene("idle")
    setPsqlText("")
    setPhase({ kind: "typing-psql", charIndex: 0 })
    resetInteractiveTerminal()
    setTuiActive(false)
  }, [clearTypingTimeout, clearSceneTimers, resetInteractiveTerminal])

  const getAnchorRect = useCallback((): WindowRect | null => {
    const anchor = psqlRowRef.current
    const container = terminalContainerRef.current
    if (!anchor) return null

    const rect = anchor.getBoundingClientRect()
    const isMd = window.innerWidth >= 768

    // Overlay layout from window edge to text:
    //   border(3) + header-height(40) + header-border-bottom(2) + content-padding-top
    //   Mobile: py-6 = 24px  →  3 + 42 + 24 = 69  →  69 - 4 (button py-1) = 65
    //   Desktop: py-8 = 32px →  3 + 42 + 32 = 77  →  77 - 4 (button py-1) = 73
    const headerOffset = isMd ? 73 : 65

    //   border(3) + content-padding-left
    //   Mobile: px-8 = 32px  →  3 + 32 = 35  →  35 - 8 (button px-2) = 27
    //   Desktop: px-10 = 40px → 3 + 40 = 43  →  43 - 8 (button px-2) = 35
    const leftOffset = isMd ? 35 : 27

    // Use the container width so the header spans the full content area
    const containerRect = container?.getBoundingClientRect()
    const containerWidth = containerRect
      ? containerRect.width + leftOffset * 2
      : rect.width + leftOffset * 2

    // Align window left edge so the text lines up
    const containerLeft = containerRect
      ? containerRect.left - leftOffset
      : rect.left - leftOffset

    return {
      top: rect.top - headerOffset,
      left: containerLeft,
      width: containerWidth,
      height: rect.height + headerOffset + (isMd ? 32 : 24),
      radius: 10,
    }
  }, [])

  const openTerminalWindow = useCallback(() => {
    if (scene !== "armed") return
    const anchorRect = getAnchorRect()
    if (!anchorRect) return

    const REVEAL_HOLD_MS = 280
    const DELAY_MS = 50

    clearSceneTimers()
    resetInteractiveTerminal()
    setBackdropVisible(false)
    setWindowContentVisible(false)
    setWindowRect(anchorRect)
    setScene("opening")

    // Phase 1: After a short delay, fade the window in at the anchor position.
    // The user sees the header + borders form around the psql text.
    morphTimeoutRef.current = setTimeout(() => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setBackdropVisible(true)
        })
      })

      // Phase 2: After holding at anchor, morph to the centered position.
      contentRevealTimeoutRef.current = setTimeout(() => {
        setWindowRect(getCenteredWindowRect())

        // Phase 3: Once the morph is underway, crossfade to interactive content.
        keyPressTimeoutRef.current = setTimeout(() => {
          setWindowContentVisible(true)
        }, 280)

        // Phase 4: Morph complete — terminal is fully open.
        setTimeout(() => {
          setScene("open")
        }, OPEN_MORPH_MS)
      }, REVEAL_HOLD_MS)
    }, DELAY_MS)
  }, [scene, getAnchorRect, clearSceneTimers, resetInteractiveTerminal])

  const closeTerminalWindow = useCallback(() => {
    if (scene === "idle") return
    clearSceneTimers()

    if (scene === "armed") {
      restartPsqlLoop()
      return
    }

    const anchorRect = getAnchorRect()
    if (!anchorRect) {
      restartPsqlLoop()
      return
    }

    setScene("closing")
    setEnterAnim("idle")
    setWindowContentVisible(false)
    setBackdropVisible(false)

    requestAnimationFrame(() => {
      setWindowRect(anchorRect)
    })

    morphTimeoutRef.current = setTimeout(() => {
      restartPsqlLoop()
    }, CLOSE_MORPH_MS + 60)
  }, [scene, clearSceneTimers, restartPsqlLoop, getAnchorRect])

  const triggerEnterAction = useCallback((fromKeyboard: boolean) => {
    if (scene !== "armed") return

    if (keyPressTimeoutRef.current) clearTimeout(keyPressTimeoutRef.current)
    clearEnterHintTimer()
    setEnterHintActive(false)

    // Phase 1: Press down (100ms)
    setEnterAnim("pressed")

    keyPressTimeoutRef.current = setTimeout(() => {
      // Phase 2: Spring bounce up + scale up (150ms)
      setEnterAnim("bounce")

      keyPressTimeoutRef.current = setTimeout(() => {
        // Phase 3: Collapse to nothing (250ms)
        setEnterAnim("collapse")

        keyPressTimeoutRef.current = setTimeout(() => {
          // Phase 4: Done — open the terminal
          setEnterAnim("idle")
          openTerminalWindow()
        }, 250)
      }, 150)
    }, fromKeyboard ? 160 : 150)
  }, [scene, openTerminalWindow, clearEnterHintTimer])

  const armTerminal = useCallback(() => {
    if (!triggerReady) return
    freezeTypingForEasterEgg()
    setScene("armed")
  }, [triggerReady, freezeTypingForEasterEgg])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // When the TUI is active, it handles its own keyboard events
      if (tuiActive) return

      // While the landing "typing" is still running, any keypress (or Enter) skips it.
      // (We intentionally ignore navigation/modifier keys to avoid breaking focus behavior.)
      if (scene === "idle") {
        if (["Tab", "Escape", "Shift", "Control", "Alt", "Meta"].includes(event.key)) return
        event.preventDefault()
        skipToArmedState()
        return
      }

      if (event.key === "Enter" && scene === "armed") {
        event.preventDefault()
        triggerEnterAction(true)
        return
      }

      if (event.key === "Escape") {
        event.preventDefault()
        closeTerminalWindow()
      }
    }

    const handlePointerDown = (_event: PointerEvent) => {
      if (tuiActive) return
      if (scene !== "idle") return
      skipToArmedState()
    }

    window.addEventListener("keydown", handleKeyDown)
    window.addEventListener("pointerdown", handlePointerDown, true)
    return () => {
      window.removeEventListener("keydown", handleKeyDown)
      window.removeEventListener("pointerdown", handlePointerDown, true)
    }
  }, [scene, tuiActive, skipToArmedState, triggerEnterAction, closeTerminalWindow])

  useEffect(() => {
    const updateViewportMode = () => {
      setIsSmallViewport(window.innerWidth < 900)
    }
    updateViewportMode()
    window.addEventListener("resize", updateViewportMode)
    return () => window.removeEventListener("resize", updateViewportMode)
  }, [])

  useEffect(() => {
    if (scene !== "open") return

    const handleResize = () => {
      setWindowRect(getCenteredWindowRect())
    }
    window.addEventListener("resize", handleResize)
    return () => window.removeEventListener("resize", handleResize)
  }, [scene])

  useEffect(() => {
    if (scene !== "open" || !windowContentVisible) return
    if (!isScrollPinnedToBottom) return
    const viewport = terminalViewportRef.current
    if (!viewport) return
    viewport.scrollTop = viewport.scrollHeight
  }, [scene, windowContentVisible, isScrollPinnedToBottom, interactiveHistory, terminalBuffer.command])

  useEffect(() => {
    if (scene !== "open" || !windowContentVisible) return
    const frame = requestAnimationFrame(() => {
      terminalInputRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [scene, windowContentVisible])

  const handlePsqlClick = useCallback(() => {
    if (scene === "armed") {
      if (enterAnim === "idle") triggerEnterHint()
      return
    }
    armTerminal()
  }, [scene, enterAnim, triggerEnterHint, armTerminal])

  const focusTerminalPrompt = useCallback(() => {
    terminalInputRef.current?.focus()
  }, [])

  const handleTerminalViewportScroll = useCallback((event: ReactUIEvent<HTMLDivElement>) => {
    const target = event.currentTarget
    const distanceFromBottom = target.scrollHeight - target.scrollTop - target.clientHeight
    setIsScrollPinnedToBottom(distanceFromBottom <= 20)
  }, [])

  const handleTerminalInputKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (scene !== "open") return
    if (event.nativeEvent.isComposing) return

    const hasWordModifier = event.altKey || event.ctrlKey
    const commandHistory = interactiveHistory
      .map((entry) => entry.command)
      .filter((command) => command.trim().length > 0)

    // Compute current selection range
    const selRange = getSelectionRange(selectionAnchor, terminalBuffer.caretIndex)
    const hasActiveSelection = hasSelection(selRange)

    // Cmd/Ctrl+A: select all
    if ((event.metaKey || event.ctrlKey) && event.key === "a") {
      event.preventDefault()
      setSelectionAnchor(0)
      setTerminalBuffer((prev) => ({
        ...prev,
        caretIndex: prev.command.length,
      }))
      return
    }

    // Cmd/Ctrl+C: copy selection
    if ((event.metaKey || event.ctrlKey) && event.key === "c") {
      if (hasActiveSelection && selRange) {
        event.preventDefault()
        const selectedText = terminalBuffer.command.slice(selRange.start, selRange.end)
        navigator.clipboard.writeText(selectedText)
      }
      return
    }

    // Cmd/Ctrl+X: cut selection
    if ((event.metaKey || event.ctrlKey) && event.key === "x") {
      if (hasActiveSelection && selRange) {
        event.preventDefault()
        const selectedText = terminalBuffer.command.slice(selRange.start, selRange.end)
        navigator.clipboard.writeText(selectedText)
        resetHistoryNavigation()
        setSelectionAnchor(null)
        setTerminalBuffer(deleteSelection(terminalBuffer, selRange))
      }
      return
    }

    if (event.key === "ArrowUp") {
      if (event.shiftKey) {
        event.preventDefault()
        if (selectionAnchor === null) setSelectionAnchor(terminalBuffer.caretIndex)
        const { caretIndex: newCaret, preferredColumn: newCol } = moveCaretVertically(
          terminalBuffer.command,
          terminalBuffer.caretIndex,
          -1,
          preferredColumnRef.current,
        )
        preferredColumnRef.current = newCol
        setTerminalBuffer((prev) => ({ ...prev, caretIndex: newCaret }))
        return
      }
      event.preventDefault()
      setSelectionAnchor(null)
      preferredColumnRef.current = null
      if (commandHistory.length === 0) return

      if (historyNavigationIndex === null) {
        const latestHistoryIndex = commandHistory.length - 1
        const recalledCommand = commandHistory[latestHistoryIndex] ?? ""
        setHistoryDraftBuffer(terminalBuffer)
        setHistoryNavigationIndex(latestHistoryIndex)
        setTerminalBuffer({
          command: recalledCommand,
          caretIndex: recalledCommand.length,
        })
      } else {
        const nextHistoryIndex = Math.max(historyNavigationIndex - 1, 0)
        const recalledCommand = commandHistory[nextHistoryIndex] ?? ""
        setHistoryNavigationIndex(nextHistoryIndex)
        setTerminalBuffer({
          command: recalledCommand,
          caretIndex: recalledCommand.length,
        })
      }

      setIsScrollPinnedToBottom(true)
      return
    }

    if (event.key === "ArrowDown") {
      if (event.shiftKey) {
        event.preventDefault()
        if (selectionAnchor === null) setSelectionAnchor(terminalBuffer.caretIndex)
        const { caretIndex: newCaret, preferredColumn: newCol } = moveCaretVertically(
          terminalBuffer.command,
          terminalBuffer.caretIndex,
          1,
          preferredColumnRef.current,
        )
        preferredColumnRef.current = newCol
        setTerminalBuffer((prev) => ({ ...prev, caretIndex: newCaret }))
        return
      }
      event.preventDefault()
      setSelectionAnchor(null)
      preferredColumnRef.current = null
      if (historyNavigationIndex === null) return

      if (historyNavigationIndex < commandHistory.length - 1) {
        const nextHistoryIndex = historyNavigationIndex + 1
        const recalledCommand = commandHistory[nextHistoryIndex] ?? ""
        setHistoryNavigationIndex(nextHistoryIndex)
        setTerminalBuffer({
          command: recalledCommand,
          caretIndex: recalledCommand.length,
        })
      } else {
        setHistoryNavigationIndex(null)
        setHistoryDraftBuffer(null)
        setTerminalBuffer(historyDraftBuffer ?? {
          command: "",
          caretIndex: 0,
        })
      }

      setIsScrollPinnedToBottom(true)
      return
    }

    if (event.key === "ArrowLeft") {
      preferredColumnRef.current = null

      if (event.shiftKey) {
        event.preventDefault()
        if (selectionAnchor === null) setSelectionAnchor(terminalBuffer.caretIndex)
        if (event.metaKey) {
          setTerminalBuffer((prev) => ({
            ...prev,
            caretIndex: getCurrentLineBounds(prev.command, prev.caretIndex).start,
          }))
        } else if (hasWordModifier) {
          setTerminalBuffer((prev) => ({
            ...prev,
            caretIndex: getPreviousWordStart(prev.command, prev.caretIndex),
          }))
        } else {
          setTerminalBuffer((prev) => ({
            ...prev,
            caretIndex: Math.max(prev.caretIndex - 1, 0),
          }))
        }
        return
      }

      setSelectionAnchor(null)

      if (event.metaKey) {
        event.preventDefault()
        setTerminalBuffer((prev) => ({
          ...prev,
          caretIndex: getCurrentLineBounds(prev.command, prev.caretIndex).start,
        }))
        return
      }

      if (hasWordModifier) {
        event.preventDefault()
        setTerminalBuffer((prev) => ({
          ...prev,
          caretIndex: getPreviousWordStart(prev.command, prev.caretIndex),
        }))
        return
      }

      event.preventDefault()
      if (hasActiveSelection && selRange) {
        setTerminalBuffer((prev) => ({
          ...prev,
          caretIndex: selRange.start,
        }))
      } else {
        setTerminalBuffer((prev) => ({
          ...prev,
          caretIndex: Math.max(prev.caretIndex - 1, 0),
        }))
      }
      return
    }

    if (event.key === "ArrowRight") {
      preferredColumnRef.current = null

      if (event.shiftKey) {
        event.preventDefault()
        if (selectionAnchor === null) setSelectionAnchor(terminalBuffer.caretIndex)
        if (event.metaKey) {
          setTerminalBuffer((prev) => ({
            ...prev,
            caretIndex: getCurrentLineBounds(prev.command, prev.caretIndex).end,
          }))
        } else if (hasWordModifier) {
          setTerminalBuffer((prev) => ({
            ...prev,
            caretIndex: getNextWordEnd(prev.command, prev.caretIndex),
          }))
        } else {
          setTerminalBuffer((prev) => ({
            ...prev,
            caretIndex: Math.min(prev.caretIndex + 1, prev.command.length),
          }))
        }
        return
      }

      setSelectionAnchor(null)

      if (event.metaKey) {
        event.preventDefault()
        setTerminalBuffer((prev) => ({
          ...prev,
          caretIndex: getCurrentLineBounds(prev.command, prev.caretIndex).end,
        }))
        return
      }

      if (hasWordModifier) {
        event.preventDefault()
        setTerminalBuffer((prev) => ({
          ...prev,
          caretIndex: getNextWordEnd(prev.command, prev.caretIndex),
        }))
        return
      }

      event.preventDefault()
      if (hasActiveSelection && selRange) {
        setTerminalBuffer((prev) => ({
          ...prev,
          caretIndex: selRange.end,
        }))
      } else {
        setTerminalBuffer((prev) => ({
          ...prev,
          caretIndex: Math.min(prev.caretIndex + 1, prev.command.length),
        }))
      }
      return
    }

    if (event.key === "Home") {
      event.preventDefault()
      preferredColumnRef.current = null
      if (event.shiftKey) {
        if (selectionAnchor === null) setSelectionAnchor(terminalBuffer.caretIndex)
      } else {
        setSelectionAnchor(null)
      }
      setTerminalBuffer((prev) => ({
        ...prev,
        caretIndex: getCurrentLineBounds(prev.command, prev.caretIndex).start,
      }))
      return
    }

    if (event.key === "End") {
      event.preventDefault()
      preferredColumnRef.current = null
      if (event.shiftKey) {
        if (selectionAnchor === null) setSelectionAnchor(terminalBuffer.caretIndex)
      } else {
        setSelectionAnchor(null)
      }
      setTerminalBuffer((prev) => ({
        ...prev,
        caretIndex: getCurrentLineBounds(prev.command, prev.caretIndex).end,
      }))
      return
    }

    if (event.key === "Backspace") {
      preferredColumnRef.current = null

      // If there's a selection, delete it
      if (hasActiveSelection && selRange) {
        event.preventDefault()
        resetHistoryNavigation()
        setSelectionAnchor(null)
        setTerminalBuffer(deleteSelection(terminalBuffer, selRange))
        return
      }

      setSelectionAnchor(null)

      // macOS: Cmd+Backspace clears the whole prompt line.
      // Windows/Linux nicety: Ctrl+Shift+Backspace does the same.
      if (event.metaKey || (event.ctrlKey && event.shiftKey)) {
        event.preventDefault()
        resetHistoryNavigation()
        setTerminalBuffer({
          command: "",
          caretIndex: 0,
        })
        return
      }

      // macOS Option+Backspace / Windows Ctrl+Backspace -> delete previous word
      if (event.altKey || (event.ctrlKey && !event.shiftKey)) {
        event.preventDefault()
        resetHistoryNavigation()
        setTerminalBuffer((prev) => deleteBackwardWord(prev, getPreviousWordStart))
        return
      }

      event.preventDefault()
      resetHistoryNavigation()
      setTerminalBuffer((prev) => deleteBackwardCharacter(prev))
      return
    }

    if (event.key === "Delete") {
      preferredColumnRef.current = null

      // If there's a selection, delete it
      if (hasActiveSelection && selRange) {
        event.preventDefault()
        resetHistoryNavigation()
        setSelectionAnchor(null)
        setTerminalBuffer(deleteSelection(terminalBuffer, selRange))
        return
      }

      setSelectionAnchor(null)

      // Ctrl/Option+Delete removes the next word.
      if (hasWordModifier) {
        event.preventDefault()
        resetHistoryNavigation()
        setTerminalBuffer((prev) => deleteForwardWord(prev, getNextWordEnd))
        return
      }

      event.preventDefault()
      resetHistoryNavigation()
      setTerminalBuffer((prev) => deleteForwardCharacter(prev))
      return
    }

    if (event.key === "Enter") {
      event.preventDefault()
      preferredColumnRef.current = null
      setSelectionAnchor(null)

      if (event.shiftKey || isCommandIncomplete(terminalBuffer.command)) {
        resetHistoryNavigation()
        setTerminalBuffer((prev) => insertTextAtCaret(prev, "\n"))
        setIsScrollPinnedToBottom(true)
        return
      }

      resetHistoryNavigation()
      const submittedCommand = terminalBuffer.command
      const executionResult = executeCommand(submittedCommand)

      if (executionResult.openTui) {
        const connInfo = parsePsqlConnectionFromCommand(submittedCommand)

        // Stage 1: show connection info
        const connectingLines: CommandOutputLine[] = connInfo
          ? [
              [
                { text: "Connecting to ", color: C.dim },
                { text: `${connInfo.host}:${connInfo.port}`, color: C.text },
              ],
              [
                { text: "  user: ", color: C.dim },
                { text: connInfo.user, color: C.text },
                { text: "  db: ", color: C.dim },
                { text: connInfo.database, color: C.text },
              ],
            ]
          : [
              [{ text: "Connecting...", color: C.dim }],
            ]

        setInteractiveHistory((prev) => [
          ...prev,
          { command: submittedCommand, output: connectingLines },
        ])
        setTerminalBuffer({ command: "", caretIndex: 0 })
        setIsScrollPinnedToBottom(true)

        // Stage 2: reveal connection art
        setTimeout(() => {
          setInteractiveHistory((prev) => {
            const updated = [...prev]
            const last = updated[updated.length - 1]
            updated[updated.length - 1] = {
              ...last,
              output: [
                ...last.output,
                "",
                [{ text: "    ╔════════╗     ╔════════╗", color: C.dim }],
                [
                  { text: "    ║ ", color: C.dim },
                  { text: "stripe", color: C.text },
                  { text: " ╠═══", color: C.dim },
                  { text: "psql", color: C.text },
                  { text: "═══║ ", color: C.dim },
                  { text: "you", color: C.text },
                ],
                [{ text: "    ╚════════╝     ╚════════╝", color: C.dim }],
              ],
            }
            return updated
          })
          setIsScrollPinnedToBottom(true)

          // Stage 3: open TUI after the ASCII frame is actually painted.
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              setTimeout(() => {
                setTuiActive(true)
              }, 500)
            })
          })
        }, 200)

        return
      }

      if (executionResult.clearScreen) {
        setInteractiveHistory([])
        const viewport = terminalViewportRef.current
        if (viewport) viewport.scrollTop = 0
      } else {
        if (submittedCommand.trim().length > 0) {
          setInteractiveHistory((prev) => [
            ...prev,
            {
              command: submittedCommand,
              output: executionResult.output,
            },
          ])
        }
      }

      setTerminalBuffer({
        command: "",
        caretIndex: 0,
      })
      setIsScrollPinnedToBottom(true)
      return
    }

    if (event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      preferredColumnRef.current = null
      resetHistoryNavigation()

      if (hasActiveSelection && selRange) {
        setSelectionAnchor(null)
        setTerminalBuffer(replaceSelection(terminalBuffer, selRange, event.key))
      } else {
        setSelectionAnchor(null)
        setTerminalBuffer((prev) => insertTextAtCaret(prev, event.key))
      }
      setIsScrollPinnedToBottom(true)
    }
  }, [
    scene,
    interactiveHistory,
    historyNavigationIndex,
    historyDraftBuffer,
    terminalBuffer,
    selectionAnchor,
    resetHistoryNavigation,
  ])

  const handleTerminalInputPaste = useCallback((event: React.ClipboardEvent<HTMLDivElement>) => {
    event.preventDefault()
    const pastedText = event.clipboardData.getData("text/plain")
    if (!pastedText) return

    resetHistoryNavigation()

    const selRange = getSelectionRange(selectionAnchor, terminalBuffer.caretIndex)
    const hasActiveSelection = hasSelection(selRange)

    setSelectionAnchor(null)

    if (hasActiveSelection && selRange) {
      setTerminalBuffer(replaceSelection(terminalBuffer, selRange, pastedText))
    } else {
      setTerminalBuffer((prev) => insertTextAtCaret(prev, pastedText))
    }
    setIsScrollPinnedToBottom(true)
  }, [resetHistoryNavigation, selectionAnchor, terminalBuffer])

  return (
    <div className="relative z-10 flex h-full w-full items-center justify-center">
      <div ref={terminalContainerRef} className="w-fit max-w-[calc(100vw-1.5rem)] px-6 font-mono">
        {/* Invisible spacer: renders the full psql line + Enter button
            so the container has its final width from the start, preventing
            content shift as the psql string types in character by character. */}
        <div className="h-0 overflow-hidden flex items-start gap-x-3" aria-hidden="true">
          <span className="leading-7 whitespace-pre"><TerminalLine text={PSQL_LINE} tone="light" /></span>
          <span className="inline-flex h-8 items-center px-4 text-sm font-semibold uppercase tracking-[0.12em] shrink-0">Enter</span>
        </div>
        {/* Completed lines */}
        {completedLines.map((line, i) => (
          <div key={i} className="leading-7 whitespace-pre">
            {line === "" ? (
              <br />
            ) : line.startsWith("$ ") ? (
              <CopyableCommandLine text={line} />
            ) : (
              <TerminalLine text={line} tone="light" />
            )}
          </div>
        ))}

        {/* Currently typing static line */}
        {isTypingStaticLines && currentLineText !== undefined && (
          <div className="leading-7 whitespace-pre">
            <TerminalLine text={currentLineText} tone="light" />
            <BlockCaret visible={cursorVisible} color={UI_COLORS.accent} />
          </div>
        )}

        {/* PSQL line (always shown once we reach it) */}
        {!isTypingStaticLines && (
          <div
            className={`relative flex items-start gap-x-3 gap-y-2 transition-opacity duration-500 ${
              isOverlayActive ? "pointer-events-none opacity-0" : "opacity-100"
            }`}
            style={{ flexWrap: isSmallViewport ? "wrap" : "nowrap" }}
          >
            <button
              ref={psqlRowRef}
              type="button"
              onClick={handlePsqlClick}
              className={`copyable-command flex min-w-0 flex-1 items-start rounded-md px-0 py-1 text-left transition-colors duration-200 outline-none focus:outline-none ${
                triggerReady ? "cursor-pointer" : "cursor-default"
              } ${isArmed ? "bg-white/20" : "bg-transparent"}`}
              aria-label="PSQL command easter egg trigger"
            >
              <span className="min-w-0 flex-1 leading-7 whitespace-normal">
                {psqlText.length > 0 && (() => {
                  const processed = keepPromptCommandWithFirstArgument(psqlText)
                  const body = processed.slice(2)
                  return (
                    <>
                      <span className="text-black">{"$ "}</span>
                      <span className="command-body break-all">
                        {body}
                      </span>
                    </>
                  )
                })()}
                <BlockCaret visible={cursorVisible} color={UI_COLORS.accent} />
              </span>
            </button>

            {(isArmed || enterAnim !== "idle") ? (
              <div className={`flex-none py-0 ${
                enterAnim === "idle" ? "animate-in fade-in-0 zoom-in-95 duration-150" : ""
              } ${isSmallViewport ? "mt-1 basis-full" : ""}`}>
                <button
                  key={`enter-button-${enterHintKey}`}
                  type="button"
                  onClick={() => triggerEnterAction(false)}
                  onMouseEnter={(e) => {
                    if (enterAnim === "idle") {
                      e.currentTarget.style.boxShadow = "0 6px 0 rgba(77,71,194,0.62), 0 16px 24px -12px rgba(42,37,112,0.5), inset 0 1px 0 rgba(255,255,255,0.86)"
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (enterAnim === "idle") {
                      e.currentTarget.style.boxShadow = "0 4px 0 rgba(77,71,194,0.62), 0 12px 18px -12px rgba(42,37,112,0.64), inset 0 1px 0 rgba(255,255,255,0.86)"
                    }
                  }}
                  className={`relative inline-flex h-8 py-0 items-center justify-center whitespace-nowrap rounded-md px-4 text-sm font-semibold uppercase tracking-[0.12em] text-[#211f66] ${
                    enterAnim === "idle" ? "hover:-translate-y-[3px]" : ""
                  }`}
                  style={{
                    border: "1px solid rgba(99, 91, 255, 0.42)",
                    transitionProperty: "transform, box-shadow, background-color, opacity",
                    transitionDuration: enterAnim === "pressed" ? "80ms"
                      : enterAnim === "bounce" ? "150ms"
                      : enterAnim === "collapse" ? "250ms"
                      : "200ms",
                    transitionTimingFunction: enterAnim === "bounce" ? "cubic-bezier(0.34, 1.56, 0.64, 1)"
                      : enterAnim === "collapse" ? "cubic-bezier(0.22, 1.2, 0.64, 1)"
                      : "ease-out",
                    transform: enterAnim === "pressed" ? "translateY(2px) scale(1)"
                      : enterAnim === "bounce" ? "translateY(-2px) scale(1.02)"
                      : enterAnim === "collapse" ? "translateY(0px) scale(0)"
                      : undefined,
                    animation: enterAnim === "idle" && enterHintActive
                      ? `enter-button-vibrate ${UI_TIMINGS.enterHintMs}ms cubic-bezier(0.22, 1, 0.36, 1) both`
                      : undefined,
                    opacity: 1,
                    backgroundColor: enterAnim === "pressed" ? "rgba(225, 222, 255, 0.96)"
                      : "rgba(246, 245, 255, 0.96)",
                    boxShadow: enterAnim === "pressed"
                      ? "0 1px 0 rgba(77,71,194,0.62), inset 0 2px 4px rgba(77,71,194,0.25)"
                      : enterAnim === "bounce"
                      ? "0 8px 0 rgba(77,71,194,0.5), 0 20px 30px -12px rgba(42,37,112,0.45), inset 0 1px 0 rgba(255,255,255,0.86)"
                      : enterAnim === "collapse"
                      ? "0 0 0 rgba(77,71,194,0), inset 0 0 0 rgba(255,255,255,0)"
                      : "0 4px 0 rgba(77,71,194,0.62), 0 12px 18px -12px rgba(42,37,112,0.64), inset 0 1px 0 rgba(255,255,255,0.86)",
                  }}
                  aria-hidden={!isArmed}
                  aria-label="Enter easter egg action"
                >
                  <span>Enter</span>
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {isOverlayActive && windowRect && (
        <div
          className="fixed inset-0 z-[120]"
          aria-hidden={scene !== "open"}
        >
          <div
            className="absolute inset-0 transition-opacity"
            data-terminal-overlay-backdrop="true"
            style={{
              backgroundColor: "rgba(8, 7, 24, 1)",
              opacity: backdropVisible ? 0.88 : 0,
              transitionDuration: `${scene === "closing" ? 320 : BACKDROP_FADE_MS}ms`,
            }}
          />

          <div
            className={`${scene === "open" ? "pointer-events-auto" : "pointer-events-none"} absolute overflow-hidden`}
            data-terminal-overlay-window="true"
            style={{
              top: windowRect.top,
              left: windowRect.left,
              width: windowRect.width,
              height: windowRect.height,
              borderRadius: windowRect.radius,
              backgroundColor: "#0d0c21",
              color: "#f1f0ff",
              borderTop: `3px solid ${UI_COLORS.accent}`,
              borderLeft: `3px solid ${UI_COLORS.accent}`,
              borderRight: "3px solid #2a276b",
              borderBottom: "3px solid #2a276b",
              boxShadow:
                "inset 2px 2px 0 0 #7e77ff, inset -2px -2px 0 0 #17153d",
              opacity: backdropVisible ? 1 : 0,
              transitionProperty: "top,left,width,height,border-radius,box-shadow,opacity",
              transitionDuration: scene === "closing"
                ? `${CLOSE_MORPH_MS}ms,${CLOSE_MORPH_MS}ms,${CLOSE_MORPH_MS}ms,${CLOSE_MORPH_MS}ms,${CLOSE_MORPH_MS}ms,${CLOSE_MORPH_MS}ms,${Math.round(CLOSE_MORPH_MS * 0.65)}ms`
                : `${OPEN_MORPH_MS}ms,${OPEN_MORPH_MS}ms,${OPEN_MORPH_MS}ms,${OPEN_MORPH_MS}ms,${OPEN_MORPH_MS}ms,${OPEN_MORPH_MS}ms,250ms`,
              transitionTimingFunction:
                scene === "closing"
                  ? "cubic-bezier(0.4, 0, 0.2, 1)"
                  : "cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          >
            <div className="relative flex h-full flex-col font-mono">
              <div
                className="flex items-center justify-between px-4 md:px-6 shrink-0"
                style={{
                  fontFamily: "var(--font-retro), monospace",
                  height: 40,
                  backgroundColor: UI_COLORS.accent,
                  borderBottom: "2px solid #2a276b",
                  boxShadow: "inset 0 1px 0 #7e77ff, inset 0 -1px 0 #4f49c2",
                }}
              >
                <span
                  className="uppercase tracking-[0.125em]"
                  style={{ fontSize: "21.6px", color: "#ffffff", textShadow: "0.5px 0 0 #ffffff" }}
                >
                  stripe sync
                </span>

                {(scene === "open" || scene === "opening") && (
                  <button
                    type="button"
                    onClick={closeTerminalWindow}
                    className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-0.5 uppercase tracking-[0.125em] transition-all duration-150 hover:bg-[#7e77ff] hover:shadow-[inset_1px_1px_0_#b2aeff,inset_-1px_-1px_0_#38348f] active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#cdc9ff] focus-visible:ring-offset-1 focus-visible:ring-offset-[#635BFF]"
                    style={{
                      border: "none",
                      color: "#ffffff",
                      fontSize: "21.6px",
                      textShadow: "0.5px 0 0 #ffffff",
                    }}
                    aria-label="Close fullscreen terminal"
                  >
                    <span>close</span>
                    <span aria-hidden="true" style={{ fontSize: "1.1em", lineHeight: 1 }}>&#x2715;</span>
                  </button>
                )}
              </div>

              <div
                className="relative flex-1 overflow-hidden"
                style={{ backgroundColor: "#11102b" }}
              >
                <div className="pointer-events-none absolute inset-0 opacity-[0.18] [background-image:repeating-linear-gradient(0deg,rgba(128,120,255,0.18)_0px,rgba(128,120,255,0.18)_1px,transparent_1px,transparent_3px)]" />
                <div className="pointer-events-none absolute inset-0 [background:radial-gradient(ellipse_at_center,transparent_40%,rgba(0,0,0,0.55)_100%)]" />
                <div
                  className="pointer-events-none absolute inset-0"
                  style={{
                    borderTop: "2px solid #4f49c2",
                    borderLeft: "2px solid #4f49c2",
                    borderRight: "2px solid #17153d",
                    borderBottom: "2px solid #17153d",
                  }}
                />

                <div
                  className={`absolute inset-0 transition-opacity duration-300 ${
                    windowContentVisible ? "opacity-0" : "opacity-100"
                  }`}
                >
                  <div className="h-full w-full overflow-y-auto px-8 py-6 md:px-10 md:py-8">
                    <div className="leading-8 whitespace-pre tracking-[0.01em]">
                      <TerminalLine text={PSQL_LINE} tone="dark" />
                      <BlockCaret visible={cursorVisible} color={UI_COLORS.accentSoft} />
                    </div>
                  </div>
                </div>

                <div
                  className={`absolute inset-0 transition-opacity duration-300 ${
                    windowContentVisible ? "opacity-100" : "opacity-0"
                  }`}
                >
                  {tuiActive ? (
                    <DatabaseTUI
                      onExit={() => {
                        setTuiActive(false)
                        requestAnimationFrame(() => {
                          terminalInputRef.current?.focus()
                        })
                      }}
                    />
                  ) : (
                    <div
                      ref={terminalViewportRef}
                      className="h-full w-full overflow-y-auto px-8 py-6 md:px-10 md:py-8 select-text"
                      onScroll={handleTerminalViewportScroll}
                      onClick={focusTerminalPrompt}
                      role="presentation"
                    >
                      {interactiveHistory.map((entry, i) => (
                        <div key={`overlay-history-${i}`}>
                          <TerminalCommandBlock command={entry.command} />
                          {entry.output.map((line, outputIndex) => (
                            <TerminalOutputLine
                              key={`overlay-history-${i}-output-${outputIndex}`}
                              line={line}
                            />
                          ))}
                        </div>
                      ))}
                      <div
                        ref={terminalInputRef}
                        tabIndex={0}
                        onKeyDown={handleTerminalInputKeyDown}
                        onPaste={handleTerminalInputPaste}
                        className="outline-none"
                        aria-label="Interactive terminal prompt"
                        role="textbox"
                        aria-multiline={true}
                      >
                        <TerminalCommandBlock
                          command={terminalBuffer.command}
                          caretIndex={terminalBuffer.caretIndex}
                          cursorVisible={cursorVisible}
                          selectionStart={selectionStart}
                          selectionEnd={selectionEnd}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function TerminalOutputLine({ line }: { line: CommandOutputLine }) {
  // Rich output: array of colored segments
  if (Array.isArray(line)) {
    return (
      <div className="leading-8 whitespace-pre tracking-[0.01em]">
        {line.map((segment, i) => (
          <span key={i} style={{ color: segment.color }}>
            {segment.text}
          </span>
        ))}
      </div>
    )
  }

  // Plain string: auto-detect color from content
  if (line.length === 0) {
    return <div className="leading-8 whitespace-pre tracking-[0.01em]"><br /></div>
  }

  const isError = /^error[:\s]/i.test(line) || line.toLowerCase().includes("malformed")
  return (
    <div className="leading-8 whitespace-pre tracking-[0.01em]">
      <span style={{ color: isError ? C.error : C.text }}>
        {line}
      </span>
    </div>
  )
}

function TerminalCommandBlock({
  command,
  caretIndex,
  cursorVisible,
  selectionStart,
  selectionEnd,
}: {
  command: string
  caretIndex?: number
  cursorVisible?: boolean
  selectionStart?: number
  selectionEnd?: number
}) {
  const layout = getCommandLayout(command)
  const isInteractive = typeof caretIndex === "number"
  const caretLocation = isInteractive
    ? getCaretLocation(layout, caretIndex)
    : null
  const hasSelection =
    typeof selectionStart === "number" &&
    typeof selectionEnd === "number" &&
    selectionStart < selectionEnd

  return (
    <>
      {layout.lines.map((line, index) => {
        const prefix = index === 0 ? "$ " : "> "
        const isCaretLine = isInteractive && caretLocation?.lineIndex === index
        const lineStart = layout.starts[index]
        const lineLength = layout.lines[index].length

        // Compute per-line selection columns
        let selStartCol: number | undefined
        let selEndCol: number | undefined
        if (hasSelection) {
          const ls = Math.max(selectionStart! - lineStart, 0)
          const le = Math.min(selectionEnd! - lineStart, lineLength)
          if (ls < le) {
            selStartCol = ls
            selEndCol = le
          }
        }

        if (isCaretLine && caretLocation) {
          return (
            <div key={index} className="leading-8 whitespace-pre tracking-[0.01em]">
              <span style={{ color: "#f1f0ff" }}>{prefix}</span>
              {renderHighlightedShellLine(line, caretLocation.column, cursorVisible, selStartCol, selEndCol)}
            </div>
          )
        }

        return (
          <div key={index} className="leading-8 whitespace-pre tracking-[0.01em]">
            <span style={{ color: "#f1f0ff" }}>{prefix}</span>
            {renderHighlightedShellLine(line, undefined, undefined, selStartCol, selEndCol)}
          </div>
        )
      })}
    </>
  )
}

function CopyableCommandLine({ text }: { text: string }) {
  const [copyKey, setCopyKey] = useState(0)
  const [showCopied, setShowCopied] = useState(false)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isPrompt = text.startsWith("$ ")
  const promptPrefix = isPrompt ? "$ " : ""
  const promptBody = isPrompt ? text.slice(2) : text
  const copiedOverlayText = "copied!"

  const handleCopy = useCallback(() => {
    const command = isPrompt ? promptBody : text
    navigator.clipboard.writeText(command).catch(() => {})
    setCopyKey((k) => k + 1)
    setShowCopied(true)
    if (timeoutRef.current) clearTimeout(timeoutRef.current)
    timeoutRef.current = setTimeout(() => setShowCopied(false), COPY_FEEDBACK_MS)
  }, [isPrompt, promptBody, text])

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current)
    }
  }, [])

  return (
    <span className="inline-block cursor-pointer copyable-command" onClick={handleCopy}>
      {isPrompt ? (
        <>
          <span className="text-black">{promptPrefix}</span>
          <span className="relative inline-block align-top">
            <span
              key={`copy-source-${copyKey}`}
              className="command-body inline-block"
              style={showCopied ? { animation: `copy-source-text-fade ${COPY_FEEDBACK_MS}ms ease-out forwards` } : undefined}
            >
              {promptBody}
            </span>
            {showCopied && (
              <span
                key={`copy-overlay-${copyKey}`}
                className="pointer-events-none absolute inset-0 inline-block"
                style={{
                  color: UI_COLORS.accent,
                  animation: `copy-overlay-text-fade ${COPY_FEEDBACK_MS}ms ease-out forwards`,
                }}
              >
                {copiedOverlayText}
              </span>
            )}
          </span>
        </>
      ) : (
        <span className="relative inline-block align-top">
          <span
            key={`copy-source-${copyKey}`}
            className="inline-block"
            style={showCopied ? { animation: `copy-source-text-fade ${COPY_FEEDBACK_MS}ms ease-out forwards` } : undefined}
          >
            <TerminalLine text={text} tone="light" />
          </span>
          {showCopied && (
            <span
              key={`copy-overlay-${copyKey}`}
              className="pointer-events-none absolute inset-0 inline-block"
              style={{
                color: UI_COLORS.accent,
                animation: `copy-overlay-text-fade ${COPY_FEEDBACK_MS}ms ease-out forwards`,
              }}
            >
              {copiedOverlayText}
            </span>
          )}
        </span>
      )}
      {showCopied && <CopyFeedbackIcon copyKey={copyKey} durationMs={COPY_FEEDBACK_MS} />}
    </span>
  )
}

function TerminalLine({
  text,
  tone,
  promptBodyWrap = "normal",
}: {
  text: string
  tone: "light" | "dark"
  promptBodyWrap?: "normal" | "character"
}) {
  const isComment = text.startsWith("#")
  const isPrompt = text.startsWith("$")
  const darkCommentStyle = { color: "#aaa6d9" }
  const darkPromptStyle = { color: "#f1f0ff" }
  const darkBodyStyle = { color: "#d9d6ff" }
  const darkHeadingStyle = { color: "#efedff" }
  const lightBodyStyle = { color: UI_COLORS.accent }
  const promptBodyClassName = promptBodyWrap === "character" ? "break-all" : ""

  if (isComment) {
    return (
      <span
        className={tone === "dark" ? "" : "text-black"}
        style={tone === "dark" ? darkCommentStyle : undefined}
      >
        {text}
      </span>
    )
  }
  if (isPrompt) {
    return (
      <>
        <span
          className={tone === "dark" ? "" : "text-black"}
          style={tone === "dark" ? darkPromptStyle : undefined}
        >
          {"$ "}
        </span>
        <span
          className={promptBodyClassName}
          style={tone === "dark" ? darkBodyStyle : lightBodyStyle}
        >
          {text.slice(2)}
        </span>
      </>
    )
  }
  // Heading or other text
  return (
    <span
      className={tone === "dark" ? "font-medium" : "text-neutral-900 font-medium"}
      style={tone === "dark" ? darkHeadingStyle : undefined}
    >
      {text}
    </span>
  )
}
