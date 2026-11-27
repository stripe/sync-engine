import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { DocArticle } from "@/components/docs/doc-article"
import { getAllDocSlugs, getDocBySlug } from "@/lib/docs"

type PageProps = {
  params: Promise<{ slug: string[] }>
}

export function generateStaticParams() {
  return getAllDocSlugs().map((slug) => ({ slug }))
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params
  const doc = getDocBySlug(slug)
  if (!doc) return { title: "Not Found" }
  return {
    title: doc.title,
    description: doc.description,
  }
}

export default async function DocSlugPage({ params }: PageProps) {
  const { slug } = await params
  const doc = getDocBySlug(slug)
  if (!doc) notFound()
  return <DocArticle doc={doc} />
}
