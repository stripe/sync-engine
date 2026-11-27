import React from "react"
import Link from "next/link"
import Markdoc from "@markdoc/markdoc"
import { ArrowLeft, ArrowRight } from "lucide-react"
import { getPrevNextDocs, type LoadedDoc } from "@/lib/docs"
import { markdocComponents } from "./markdoc-components"

export function DocArticle({ doc }: { doc: LoadedDoc }) {
  const { prev, next } = getPrevNextDocs(doc.href)

  return (
    <div className="flex items-start gap-12">
      <article className="min-w-0 max-w-3xl flex-1">
        <div className="docs-prose">
          {Markdoc.renderers.react(doc.content, React, {
            components: markdocComponents,
          })}
        </div>

        {(prev || next) && (
          <nav
            aria-label="Pagination"
            className="mt-12 grid grid-cols-1 gap-3 border-t border-neutral-200 pt-6 sm:grid-cols-2"
          >
            {prev ? (
              <Link
                href={prev.href}
                className="group flex flex-col gap-1 rounded-lg border border-neutral-200 p-4 transition-colors hover:border-[#635BFF]/50 hover:bg-[#fafaff]"
              >
                <span className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.1em] text-neutral-400">
                  <ArrowLeft className="h-3 w-3 transition-transform group-hover:-translate-x-0.5" />
                  Previous
                </span>
                <span className="text-sm font-medium text-neutral-900 group-hover:text-[#635BFF]">
                  {prev.title}
                </span>
              </Link>
            ) : (
              <div />
            )}

            {next ? (
              <Link
                href={next.href}
                className="group flex flex-col items-end gap-1 rounded-lg border border-neutral-200 p-4 text-right transition-colors hover:border-[#635BFF]/50 hover:bg-[#fafaff]"
              >
                <span className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.1em] text-neutral-400">
                  Next
                  <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
                </span>
                <span className="text-sm font-medium text-neutral-900 group-hover:text-[#635BFF]">
                  {next.title}
                </span>
              </Link>
            ) : null}
          </nav>
        )}
      </article>

      {doc.toc.length > 0 && (
        <aside className="hidden w-52 shrink-0 xl:block">
          <div className="sticky top-20">
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-400">
              On this page
            </div>
            <ul className="space-y-2 border-l border-neutral-200 pl-3 text-xs">
              {doc.toc.map((heading) => (
                <li key={heading.id} className={heading.level === 3 ? "pl-3" : ""}>
                  <a
                    href={`#${heading.id}`}
                    className="block text-neutral-500 transition-colors hover:text-[#635BFF]"
                  >
                    {heading.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      )}
    </div>
  )
}
