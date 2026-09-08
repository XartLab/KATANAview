import type { Metadata, Viewport } from 'next'
import { Roboto_Mono } from 'next/font/google'
import { MaterialWebLoader } from '@/components/material-web-loader'
import { Providers } from './providers'
import './globals.css'

const robotoMono = Roboto_Mono({
  weight: ['400', '500', '600', '700'],
  subsets: ['latin'],
  variable: '--font-roboto-mono',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'MKT 终端 — 金融市场工作站',
  description:
    '彭博风格的金融终端：实时行情、K线图表、全球指数与财经资讯，一屏尽览。',
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fff8f2' },
    { media: '(prefers-color-scheme: dark)', color: '#0a0804' },
  ],
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN" className={robotoMono.variable} suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200&display=swap"
          rel="stylesheet"
        />
        {/* Terminal defaults to dark; apply stored theme before first paint */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem("terminal-theme")||"dark";var c=document.documentElement.classList;if(t==="dark")c.add("dark");else if(t==="tv")c.add("tv")}catch(e){document.documentElement.classList.add("dark")}`,
          }}
        />
      </head>
      <body>
        <MaterialWebLoader />
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
