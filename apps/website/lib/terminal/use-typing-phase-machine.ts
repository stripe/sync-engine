import { useEffect, type Dispatch, type SetStateAction } from "react"

export type IntroLine = {
  type: "heading" | "blank" | "comment" | "prompt"
  text: string
}

export type TypingPhase =
  | { kind: "typing-lines"; lineIndex: number; charIndex: number }
  | { kind: "typing-psql"; charIndex: number }
  | { kind: "pause-after-type" }
  | { kind: "deleting-psql"; charIndex: number }
  | { kind: "pause-after-delete" }

export type OverlayScene = "idle" | "armed" | "opening" | "open" | "closing"

type UseTypingPhaseMachineOptions = {
  scene: OverlayScene
  phase: TypingPhase
  lines: readonly IntroLine[]
  psqlLine: string
  scheduleNext: (callback: () => void, delayMs: number) => void
  getTypeDelay: () => number
  getDeleteDelay: () => number
  setPhase: (phase: TypingPhase) => void
  setCompletedLines: Dispatch<SetStateAction<string[]>>
  setCurrentLineText: (text: string) => void
  setPsqlText: (text: string) => void
}

export function useTypingPhaseMachine({
  scene,
  phase,
  lines,
  psqlLine,
  scheduleNext,
  getTypeDelay,
  getDeleteDelay,
  setPhase,
  setCompletedLines,
  setCurrentLineText,
  setPsqlText,
}: UseTypingPhaseMachineOptions) {
  useEffect(() => {
    if (scene !== "idle") return

    switch (phase.kind) {
      case "typing-lines": {
        const { lineIndex, charIndex } = phase
        if (lineIndex >= lines.length) {
          setPhase({ kind: "typing-psql", charIndex: 0 })
          return
        }

        const line = lines[lineIndex]
        if (line.type === "blank") {
          setCompletedLines((prev) => [...prev, ""])
          setCurrentLineText("")
          scheduleNext(() => {
            setPhase({ kind: "typing-lines", lineIndex: lineIndex + 1, charIndex: 0 })
          }, 100)
          return
        }

        const fullText = line.text
        if (charIndex <= fullText.length) {
          setCurrentLineText(fullText.slice(0, charIndex))
          if (charIndex === fullText.length) {
            scheduleNext(() => {
              setCompletedLines((prev) => [...prev, fullText])
              setCurrentLineText("")
              setPhase({ kind: "typing-lines", lineIndex: lineIndex + 1, charIndex: 0 })
            }, 180)
          } else {
            scheduleNext(() => {
              setPhase({ kind: "typing-lines", lineIndex, charIndex: charIndex + 1 })
            }, getTypeDelay())
          }
        }
        break
      }
      case "typing-psql": {
        const { charIndex } = phase
        if (charIndex <= psqlLine.length) {
          setPsqlText(psqlLine.slice(0, charIndex))
          if (charIndex === psqlLine.length) {
            scheduleNext(() => {
              setPhase({ kind: "pause-after-type" })
            }, 2200)
          } else {
            scheduleNext(() => {
              setPhase({ kind: "typing-psql", charIndex: charIndex + 1 })
            }, getTypeDelay())
          }
        }
        break
      }
      case "pause-after-type": {
        scheduleNext(() => {
          setPhase({ kind: "deleting-psql", charIndex: psqlLine.length })
        }, 400)
        break
      }
      case "deleting-psql": {
        const { charIndex } = phase
        if (charIndex >= 0) {
          setPsqlText(psqlLine.slice(0, charIndex))
          if (charIndex === 0) {
            scheduleNext(() => {
              setPhase({ kind: "pause-after-delete" })
            }, 600)
          } else {
            scheduleNext(() => {
              setPhase({ kind: "deleting-psql", charIndex: charIndex - 1 })
            }, getDeleteDelay())
          }
        }
        break
      }
      case "pause-after-delete": {
        scheduleNext(() => {
          setPhase({ kind: "typing-psql", charIndex: 0 })
        }, 500)
        break
      }
    }
  }, [
    scene,
    phase,
    lines,
    psqlLine,
    scheduleNext,
    getTypeDelay,
    getDeleteDelay,
    setPhase,
    setCompletedLines,
    setCurrentLineText,
    setPsqlText,
  ])
}
