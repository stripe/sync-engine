import Link from "next/link"
import { Terminal } from "@/components/terminal"
import { PixelBackground } from "@/components/pixel-background"

export default function Page() {
  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-white text-base md:text-lg">
      <PixelBackground />
      <header className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-center justify-end px-6 py-5 md:px-8">
        <Link
          href="/docs"
          className="pointer-events-auto inline-flex items-center gap-1.5 rounded-md border border-neutral-200 bg-white/90 px-3.5 py-1.5 text-sm font-medium text-neutral-900 backdrop-blur-sm transition-all duration-150 hover:-translate-y-px hover:border-[#635BFF]/60 hover:text-[#635BFF]"
        >
          <span>Docs</span>
          <span aria-hidden="true">→</span>
        </Link>
      </header>
      <Terminal />
    </main>
  )
}
