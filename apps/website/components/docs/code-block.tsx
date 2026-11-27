"use client"

import { useState, useCallback, useRef, useEffect } from "react"
import { Check, Copy } from "lucide-react"

export function CodeBlock({
  content,
  language,
}: {
  content: string
  language?: string
}) {
  const [copied, setCopied] = useState(false)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const trimmed = content.replace(/\n$/, "")

  const handleCopy = useCallback(() => {
    navigator.clipboard?.writeText(trimmed).catch(() => {})
    setCopied(true)
    if (timeoutRef.current) clearTimeout(timeoutRef.current)
    timeoutRef.current = setTimeout(() => setCopied(false), 1400)
  }, [trimmed])

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current)
    }
  }, [])

  return (
    <div className="group relative my-5 overflow-hidden rounded-lg border border-neutral-200 bg-[#0f0e24] text-[#efedff]">
      <div className="flex items-center justify-between border-b border-white/10 bg-[#151433] px-3.5 py-1.5 text-[11px] uppercase tracking-[0.1em] text-[#a7a2db]">
        <span>{language || "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-medium normal-case tracking-normal text-[#cdc9ff] transition-colors hover:bg-white/10 hover:text-white"
          aria-label="Copy code block"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-[#9ef0b8]" />
              <span className="text-[#9ef0b8]">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-3.5 text-[13px] leading-6">
        <code>{trimmed}</code>
      </pre>
    </div>
  )
}
