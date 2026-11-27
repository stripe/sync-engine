import type { Metadata } from 'next'
import { JetBrains_Mono, VT323 } from 'next/font/google'

import './globals.css'

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
})

const vt323 = VT323({
  weight: '400',
  subsets: ['latin'],
  variable: '--font-retro',
})

export const metadata: Metadata = {
  title: 'Stripe Sync Engine',
  description: 'Stream Stripe data into your own database. Open source sync engine.',
}

export const viewport = {
  themeColor: '#ffffff',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en">
      <body className={`${jetbrainsMono.variable} ${vt323.variable} font-mono antialiased`}>{children}</body>
    </html>
  )
}
