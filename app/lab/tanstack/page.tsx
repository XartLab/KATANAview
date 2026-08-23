import type { Metadata } from 'next'
import Link from 'next/link'
import { ContentAiLab } from '@/components/tanstack-lab/content-ai-lab'
import { DataStateLab } from '@/components/tanstack-lab/data-state-lab'
import { HeadlessUiLab } from '@/components/tanstack-lab/headless-ui-lab'
import styles from '@/components/tanstack-lab/tanstack-lab.module.css'

export const metadata: Metadata = {
  title: 'TanStack Compatibility Lab — KATANAview',
  description: 'Next.js 16 / React 19 下的 TanStack 非路由 React 运行时兼容性实验室。',
}

export default function TanStackLabPage() {
  return (
    <div className={styles.shell}>
      <nav className={styles.topbar} aria-label="Lab navigation">
        <Link className={styles.brand} href="/">KATANAVIEW / ORACLE</Link>
        <Link className={styles.navLink} href="/lab">Backtest Lab ↗</Link>
      </nav>

      <main className={styles.main}>
        <section className={styles.intro} aria-labelledby="lab-title">
          <div>
            <p className={styles.kicker}>Compatibility surface · 2026-08</p>
            <h1 id="lab-title">TanStack React Suite</h1>
            <p className={styles.lede}>13 项当前官方非路由 React 产品，在同一个 Next.js 16 / React 19 Server Components 构建中执行最小真实行为。</p>
          </div>
          <p className={styles.guardrail}>此页是依赖风险隔离层，不是第二套产品壳。Terminal、Workspace、Replay、RiskGate 与 kd-feed 的所有权保持不变；这里不会启动第二条行情轮询。</p>
        </section>

        <div className={styles.summary} aria-label="Compatibility summary">
          <div className={styles.metric}><strong>13</strong><span>official products</span></div>
          <div className={styles.metric}><strong>19</strong><span>React runtime</span></div>
          <div className={styles.metric}><strong>16</strong><span>Next.js app router</span></div>
          <div className={styles.metric}><strong>1</strong><span>market clock owner</span></div>
        </div>

        <section className={styles.section} aria-labelledby="data-state-heading">
          <div className={styles.sectionHeading}>
            <h2 id="data-state-heading">01 / Data & state</h2>
            <p>远端缓存、本地 selector、reactive collection</p>
          </div>
          <DataStateLab />
        </section>

        <section className={styles.section} aria-labelledby="headless-heading">
          <div className={styles.sectionHeading}>
            <h2 id="headless-heading">02 / Headless interaction</h2>
            <p>排序、校验、热键、窗口化、输入节奏</p>
          </div>
          <HeadlessUiLab />
        </section>

        <section className={styles.section} aria-labelledby="content-heading">
          <div className={styles.sectionHeading}>
            <h2 id="content-heading">03 / Content & transport</h2>
            <p>图形、内容树、语法 token、AG-UI 边界、开发工具</p>
          </div>
          <ContentAiLab />
        </section>
      </main>
    </div>
  )
}
