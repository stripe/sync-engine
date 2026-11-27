import { notFound } from "next/navigation"
import { DocArticle } from "@/components/docs/doc-article"
import { getDocBySlug } from "@/lib/docs"

export default function DocsIndexPage() {
  const doc = getDocBySlug([])
  if (!doc) notFound()
  return <DocArticle doc={doc} />
}
