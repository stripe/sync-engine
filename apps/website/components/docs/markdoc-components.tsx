import React, { type ReactNode } from "react"
import Link from "next/link"
import { CodeBlock } from "./code-block"

function Heading({
  level,
  id,
  children,
}: {
  level: number
  id?: string
  children?: ReactNode
}) {
  const Tag = `h${Math.min(Math.max(level, 1), 6)}` as
    | "h1"
    | "h2"
    | "h3"
    | "h4"
    | "h5"
    | "h6"

  const classes: Record<number, string> = {
    1: "mb-4 text-2xl md:text-3xl font-semibold tracking-tight text-neutral-950",
    2: "mt-10 mb-3 scroll-mt-20 border-b border-neutral-200 pb-2 text-lg md:text-xl font-semibold tracking-tight text-neutral-950",
    3: "mt-7 mb-2.5 scroll-mt-20 text-base font-semibold text-neutral-900",
    4: "mt-5 mb-2 scroll-mt-20 text-sm font-semibold text-neutral-900",
  }

  return (
    <Tag id={id} className={classes[level] ?? classes[4]}>
      {children}
    </Tag>
  )
}

function Fence({
  content,
  language,
}: {
  content: string
  language?: string
}) {
  return <CodeBlock content={content} language={language} />
}

function InlineCode({ content }: { content: string }) {
  return (
    <code className="rounded bg-[#f4f3ff] px-1.5 py-0.5 text-[0.875em] font-medium text-[#4f46e5]">
      {content}
    </code>
  )
}

function Table({ children }: { children?: ReactNode }) {
  return (
    <div className="my-5 overflow-x-auto rounded-lg border border-neutral-200">
      <table className="docs-table w-full border-collapse text-left text-xs md:text-[13px]">
        {children}
      </table>
    </div>
  )
}

function DocLink({
  href,
  title,
  children,
}: {
  href: string
  title?: string
  children?: ReactNode
}) {
  const className =
    "font-medium text-[#635BFF] underline decoration-[#635BFF]/35 underline-offset-4 transition-colors hover:text-[#4b43d6] hover:decoration-[#635BFF]"

  if (href.startsWith("/")) {
    return (
      <Link href={href} title={title} className={className}>
        {children}
      </Link>
    )
  }

  return (
    <a
      href={href}
      title={title}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
    >
      {children}
    </a>
  )
}

function Blockquote({ children }: { children?: ReactNode }) {
  return (
    <blockquote className="my-5 border-l-2 border-[#635BFF] bg-[#f8f7ff] px-4 py-3 text-sm text-neutral-700 [&>p]:my-0">
      {children}
    </blockquote>
  )
}

function Hr() {
  return <hr className="my-8 border-neutral-200" />
}

export const markdocComponents = {
  Heading,
  Fence,
  InlineCode,
  Table,
  DocLink,
  Blockquote,
  Hr,
}
