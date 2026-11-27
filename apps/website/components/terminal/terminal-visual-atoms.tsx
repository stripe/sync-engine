import { Copy } from "lucide-react"
import { UI_COLORS } from "@/lib/ui-theme-tokens"

export function BlockCaret({
  visible,
  color,
}: {
  visible: boolean
  color: string
}) {
  return (
    <span
      className="inline-block w-[0.55em] h-[1.1em] align-middle -mt-0.5 ml-px"
      style={{ backgroundColor: visible ? color : "transparent" }}
    />
  )
}

export function TerminalCaret({ visible }: { visible: boolean }) {
  return (
    <span
      style={{
        display: "inline-block",
        width: "0.55em",
        height: "1.1em",
        marginRight: "-0.55em",
        verticalAlign: "middle",
        marginTop: "-0.125rem",
        backgroundColor: visible ? "rgba(205, 201, 255, 0.75)" : "transparent",
        position: "relative",
        zIndex: 1,
        pointerEvents: "none",
      }}
    />
  )
}

export function CopyFeedbackIcon({
  copyKey,
  durationMs,
}: {
  copyKey: number
  durationMs: number
}) {
  return (
    <span
      key={copyKey}
      className="inline-flex items-center align-middle ml-2"
      style={{ animation: `copy-feedback-icon ${durationMs}ms ease-out forwards` }}
    >
      <Copy size={14} style={{ color: UI_COLORS.accent }} />
    </span>
  )
}
