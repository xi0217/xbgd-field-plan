import { useEffect, useMemo, useRef, useState } from 'react'
import { CELL, cellOrigin, gridSpec } from '@core/gridSpec'

/* ============================================================================
 * M1 骨架自检页 —— 只做三件事，别在这里加功能：
 *   1. 证明窗口能起、HMR 生效（M1-1）
 *   2. 证明 Tailwind 色板与原型一致（M1-2）
 *   3. 证明 1024×680 下能排下 ≥12×9 且不横向滚动（M1-3）
 * 静态网格只是用来量尺寸的脚手架，真正的画布在 M3 重写（带交互与撤销）。
 * ==========================================================================*/

const RAIL_W = 236
const DEBOUNCE_MS = 160

export default function App() {
  const wrapRef = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const [area, setArea] = useState({ w: 0, h: 0 })
  const [bridge, setBridge] = useState('检测中…')

  /* 容器尺寸 → 行列数。160ms 防抖，跟原型一致（拖窗口时不要每帧重排） */
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return

    const push = (w: number, h: number) => {
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setArea({ w, h }), DEBOUNCE_MS)
    }

    const ro = new ResizeObserver(() => {
      /* 用 clientWidth/clientHeight（含 padding、不含边框），与原型 wrap 的口径一致；
         contentRect 是已排除 padding 的，再套 gridSpec 的 -28 就会扣两遍 */
      push(el.clientWidth, el.clientHeight)
    })
    ro.observe(el)

    setArea({ w: el.clientWidth, h: el.clientHeight })

    return () => {
      window.clearTimeout(timer.current)
      ro.disconnect()
    }
  }, [])

  /* 桥接自检：能拿到白名单方法，且拿不到 require / process（M1-4 验收） */
  useEffect(() => {
    const noRequire = typeof (window as unknown as { require?: unknown }).require === 'undefined'
    const hasApi = typeof window.api?.layout?.save === 'function'
    void window.api
      ?.appInfo()
      .then((info) => {
        setBridge(
          `${hasApi && noRequire ? '✓' : '✗'} 桥接就绪 · ${info.appId} · v${info.version}` +
            (noRequire ? ' · 无 require' : ' · 警告：require 可达'),
        )
      })
      .catch((err: Error) => setBridge(`✗ 桥接失败：${err.message}`))
  }, [])

  const spec = useMemo(() => gridSpec(area.w, area.h), [area.w, area.h])
  const cells = useMemo(() => Array.from({ length: spec.cols * spec.rows }, (_, i) => i), [spec.cols, spec.rows])

  return (
    <div className="flex h-full bg-bg text-ink">
      {/* ---------------- 左栏：调色板（M2 接入数据后填内容） ---------------- */}
      <aside className="flex shrink-0 flex-col border-r border-line bg-panel" style={{ width: RAIL_W }}>
        <div className="border-b border-line px-3 py-2.5">
          <div className="text-[13px] font-semibold">布局规划器</div>
          <div className="mt-0.5 text-[11px] text-sub">α 骨架 · 未接规则引擎</div>
        </div>

        <div className="flex-1 space-y-2 overflow-auto p-2.5">
          <div className="rounded-md border border-line bg-panel p-2.5">
            <div className="text-[11px] font-medium text-sub">作物（12 种）</div>
            <div className="mt-1.5 grid grid-cols-4 gap-1">
              {Array.from({ length: 12 }, (_, i) => (
                <div
                  key={i}
                  className="flex h-11 items-center justify-center rounded border border-line bg-bg text-[10px] text-sub-2"
                  title="M2 接入 crops.json 后显示真实作物"
                >
                  {i + 1}
                </div>
              ))}
            </div>
            <div className="mt-2 text-[10px] leading-relaxed text-sub-2">
              M0-4 的 <code>crops.json</code> 未填，这里先用占位格验证栅格与配色
            </div>
          </div>
        </div>

        <div className="border-t border-line px-2.5 py-2 text-[10px] leading-relaxed text-sub-2">
          纯本地工具 · 无账号 · 无服务端
        </div>
      </aside>

      {/* ---------------- 右栏：Tab + 画布 + 状态条 ---------------- */}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-10 shrink-0 items-center gap-1 border-b border-line bg-panel px-2.5">
          <span className="rounded-t border border-green-line bg-green-soft px-2.5 py-1 text-[12px] font-medium text-green">
            作物田
          </span>
          <span
            className="cursor-not-allowed rounded-t border border-line px-2.5 py-1 text-[12px] text-sub-2"
            title="花卉布局后置（M7）：一期只做作物"
          >
            花田 · 即将支持
          </span>
          <span className="ml-auto text-[11px] text-sub-2">
            {spec.cols}×{spec.rows}
          </span>
        </header>

        <div ref={wrapRef} className="min-h-0 flex-1 overflow-hidden p-[14px]">
          <div
            className="relative rounded-md border border-line bg-panel shadow-sm"
            style={{ width: spec.width, height: spec.height }}
          >
            {cells.map((i) => {
              const x = i % spec.cols
              const y = Math.floor(i / spec.cols)
              const { left, top } = cellOrigin(x, y)
              return <div key={i} className="grid-cell" style={{ left, top, width: CELL, height: CELL }} />
            })}
          </div>
        </div>

        <footer className="flex h-8 shrink-0 items-center gap-3 border-t border-line bg-panel px-2.5 text-[11px] text-sub">
          <span>
            可用区 {Math.round(spec.availW)}×{Math.round(spec.availH)}px · 格距 {CELL}+4
          </span>
          <span className="text-sub-2">|</span>
          <span>{bridge}</span>
          <span className="ml-auto text-sub-2">估算值 · 非官方数据（M4-8）</span>
        </footer>
      </main>
    </div>
  )
}
