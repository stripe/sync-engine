import type { Metadata } from "next"
import type { ReactNode } from "react"
import { DocsShell } from "@/components/docs/docs-shell"
import { DOCS_NAV } from "@/lib/docs"

export const metadata: Metadata = {
  title: {
    default: "Docs — Stripe Sync Engine",
    template: "%s — Stripe Sync Engine Docs",
  },
  description: "Documentation for @stripe/sync-engine: syncing and serving, Supabase install, CLI configuration, and Postgres schema.",
}

export default function DocsLayout({ children }: { children: ReactNode }) {
  return <DocsShell nav={DOCS_NAV}>{children}</DocsShell>
}
