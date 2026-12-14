import fs from "node:fs"
import path from "node:path"
import Markdoc, { type Config, type Node, type RenderableTreeNode } from "@markdoc/markdoc"

export type DocNavItem = {
  title: string
  href: string
  slug: string[]
}

export type DocNavSection = {
  title: string
  items: DocNavItem[]
}

export type TocHeading = {
  id: string
  title: string
  level: number
}

export type LoadedDoc = {
  title: string
  description: string
  slug: string[]
  href: string
  content: RenderableTreeNode
  toc: TocHeading[]
}

export const DOCS_NAV: DocNavSection[] = [
  {
    title: "Documentation",
    items: [
      { title: "Overview", href: "/docs", slug: [] },
      { title: "Sync & Serve", href: "/docs/sync-and-serve", slug: ["sync-and-serve"] },
      { title: "Supabase integration", href: "/docs/supabase", slug: ["supabase"] },
      { title: "CLI reference", href: "/docs/configuration", slug: ["configuration"] },
      { title: "Schema & Tables", href: "/docs/schema", slug: ["schema"] },
    ],
  },
  {
    title: "Architecture & Internals",
    items: [
      { title: "Overview", href: "/docs/architecture", slug: ["architecture"] },
      { title: "Protocol & interfaces", href: "/docs/protocol", slug: ["protocol"] },
      { title: "Stripe & Postgres internals", href: "/docs/stripe-postgres-internals", slug: ["stripe-postgres-internals"] },
      { title: "Repo map & experimental", href: "/docs/internals", slug: ["internals"] },
    ],
  },
]

const FLAT_NAV: DocNavItem[] = DOCS_NAV.flatMap((section) => section.items)

function getDocsDir(): string {
  if (process.env.DOCS_CONTENT_DIR) {
    return path.resolve(process.env.DOCS_CONTENT_DIR)
  }
  return path.join(process.cwd(), "content", "docs")
}

function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
}

function extractNodeText(node: Node): string {
  if (node.type === "text" || node.type === "code") {
    return String(node.attributes.content ?? "")
  }
  return node.children.map(extractNodeText).join("")
}

function parseFrontmatter(raw: string | undefined): Record<string, string> {
  if (!raw) return {}
  const result: Record<string, string> = {}
  for (const line of raw.split("\n")) {
    const match = /^([A-Za-z0-9_-]+):\s*(.+)$/.exec(line.trim())
    if (match) {
      result[match[1]] = match[2].replace(/^['"]|['"]$/g, "")
    }
  }
  return result
}

const markdocConfig: Config = {
  nodes: {
    heading: {
      render: "Heading",
      attributes: {
        level: { type: Number, required: true },
        id: { type: String },
      },
      transform(node, config) {
        const attributes = node.transformAttributes(config)
        const children = node.transformChildren(config)
        const text = extractNodeText(node)
        const id = attributes.id ?? slugifyHeading(text)
        return new Markdoc.Tag("Heading", { ...attributes, id }, children)
      },
    },
    fence: {
      render: "Fence",
      attributes: {
        content: { type: String, required: true },
        language: { type: String },
      },
    },
    table: {
      render: "Table",
    },
    link: {
      render: "DocLink",
      attributes: {
        href: { type: String, required: true },
        title: { type: String },
      },
    },
    blockquote: {
      render: "Blockquote",
    },
    code: {
      render: "InlineCode",
      attributes: {
        content: { type: String, required: true },
      },
    },
    hr: {
      render: "Hr",
    },
  },
}

function resolveDocFilePath(slug: string[]): string | null {
  const docsDir = getDocsDir()
  const safeSegments = slug.filter((seg) => seg && seg !== "." && seg !== ".." && !seg.includes("/"))
  if (safeSegments.length !== slug.length) return null

  const candidates =
    safeSegments.length === 0
      ? [path.join(docsDir, "index.md")]
      : [
          path.join(docsDir, ...safeSegments) + ".md",
          path.join(docsDir, ...safeSegments, "index.md"),
        ]

  for (const candidate of candidates) {
    const resolved = path.resolve(candidate)
    if (!resolved.startsWith(path.resolve(docsDir))) continue
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      return resolved
    }
  }
  return null
}

function collectMarkdownSlugs(dir: string, prefix: string[] = []): string[][] {
  if (!fs.existsSync(dir)) return []
  const slugs: string[][] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      slugs.push(...collectMarkdownSlugs(path.join(dir, entry.name), [...prefix, entry.name]))
    } else if (entry.name.endsWith(".md")) {
      const base = entry.name.slice(0, -3)
      if (base === "index") {
        if (prefix.length > 0) slugs.push(prefix)
      } else {
        slugs.push([...prefix, base])
      }
    }
  }
  return slugs
}

export function getAllDocSlugs(): string[][] {
  return collectMarkdownSlugs(getDocsDir())
}

export function getDocBySlug(slug: string[]): LoadedDoc | null {
  const filePath = resolveDocFilePath(slug)
  if (!filePath) return null

  const source = fs.readFileSync(filePath, "utf8")
  const ast = Markdoc.parse(source)
  const frontmatter = parseFrontmatter(ast.attributes.frontmatter)

  const toc: TocHeading[] = []
  for (const child of ast.children) {
    if (child.type === "heading") {
      const level = Number(child.attributes.level ?? 2)
      if (level >= 2 && level <= 3) {
        const title = extractNodeText(child)
        if (title) {
          toc.push({ id: slugifyHeading(title), title, level })
        }
      }
    }
  }

  const content = Markdoc.transform(ast, markdocConfig)
  const href = slug.length === 0 ? "/docs" : `/docs/${slug.join("/")}`
  const fallbackTitle =
    FLAT_NAV.find((item) => item.href === href)?.title ??
    (slug[slug.length - 1] ?? "Docs")

  return {
    title: frontmatter.title ?? fallbackTitle,
    description: frontmatter.description ?? "Stripe Sync Engine documentation.",
    slug,
    href,
    content,
    toc,
  }
}

export function getPrevNextDocs(href: string): {
  prev: DocNavItem | null
  next: DocNavItem | null
} {
  const index = FLAT_NAV.findIndex((item) => item.href === href)
  if (index === -1) return { prev: null, next: null }
  return {
    prev: index > 0 ? FLAT_NAV[index - 1] : null,
    next: index < FLAT_NAV.length - 1 ? FLAT_NAV[index + 1] : null,
  }
}
