import { useEffect, useMemo, useRef, useState } from 'react'
import { gridSpec } from '@core/gridSpec'
import { useCanvas } from '@state/canvasStore'
import { hydrateFromDisk, startAutosave } from '@state/persist'
import { loadCropOverrides } from '@state/docIO'
import { CanvasBoard } from '@components/CanvasBoard'
import { SidePanel } from '@components/SidePanel'
import { ScorePanel } from '@components/ScorePanel'
import { StatusBar, TopBar } from '@components/TopBar'
import { ToastHost } from '@components/ToastHost'

/* ============================================================================
 * M3 画布与编辑
 *
 * App 只做四件事：量尺寸、算行列、绑快捷键、拼布局。
 * 所有编辑动作都在 canvasStore 里，所有渲染都在 components 里 —— 这里不留业务逻辑。
 *
 * 尺寸变化 → gridSpec 给出的是「一屏能放多少格」，不是画布尺寸。
 * 真正的画布尺寸由 store.resize 决定，并且**只增不减**（方案 B）：
 * 目标尺寸会被顶到「装得下全部内容」，所以缩窗口永远不会裁掉作物。
 * ==========================================================================*/

const DEBOUNCE_MS = 160

export default function App() {
  const wrapRef = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const [area, setArea] = useState({ w: 0, h: 0 })

  const tool = useCanvas((s) => s.tool)

  /* 容器尺寸 → 行列数。160ms 防抖，与原型一致（拖窗口时不要每帧重排） */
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
    push(el.clientWidth, el.clientHeight)

    return () => {
      window.clearTimeout(timer.current)
      ro.disconnect()
    }
  }, [])

  const spec = useMemo(() => gridSpec(area.w, area.h), [area.w, area.h])

  /* 启动恢复：**必须等 area 定下来**。
     早于第一次 resize 恢复的话，存的是 12×9 初始尺寸，随后 resize 会再裁一次 ——
     两次裁剪叠在一起，大画布右下的内容会被吃掉。 */
  useEffect(() => {
    if (area.w === 0 || area.h === 0) return

    const boot = async () => {
      /* 已经恢复过就只补一次 autosave 订阅：热更新会重跑 effect，
         这里若不幂等，会叠出两份 autosave（persist 内部也会挡一层） */
      if (useCanvas.getState().hydrated) {
        startAutosave()
        return
      }
      const r = await hydrateFromDisk().catch(() => 'unavailable' as const)
      const st = useCanvas.getState()
      if (r === 'restored') st.showToast('已恢复上次的画布', 'info')
      else if (r === 'invalid') st.showToast('存档结构无法识别，已按空画布打开', 'warn')
      /* 自动存盘只能在恢复之后开：否则启动瞬间的空画布会覆盖存档 */
      startAutosave()
    }
    void boot()
  }, [area.w, area.h])

  /* 外置作物数据：启动时合并程序目录 / 用户目录的 crops.json。
     不阻塞画布恢复，读回来写进 store，调色板与自动布局等订阅 crops 的地方自动刷新。 */
  useEffect(() => {
    void loadCropOverrides()
  }, [])

  /* 尺寸定下来才重排：area 还是 0 时不算，避免先排成 6×4 再跳到 20×13。
     这里传的是「窗口能放多少格」，store.resize 负责把它顶到内容边界之上 */
  useEffect(() => {
    if (area.w === 0 || area.h === 0) return
    useCanvas.getState().resize(spec.cols, spec.rows)
  }, [area.w, area.h, spec.cols, spec.rows])

  /* 键盘：工具 1–4、撤销重做、删除、Esc。输入框里不拦，否则改名时打不了字 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return

      const st = useCanvas.getState()
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()

      if (mod && key === 'z') {
        e.preventDefault()
        if (e.shiftKey) st.redo()
        else st.undo()
        return
      }
      if (mod && key === 'y') {
        e.preventDefault()
        st.redo()
        return
      }
      if (mod && key === 's') {
        /* 原型口径：Ctrl+S 是「另存为方案」，不是文件另存为。
           文件另存走顶栏「文件 ▾」，两者语义不重叠（M4-10 注意过别做成两份保存） */
        e.preventDefault()
        st.setPlanDialogOpen(true)
        return
      }
      if (mod) return

      if (e.key === '1') {
        st.setTool('brush')
        return
      }
      if (e.key === '2') {
        st.setTool('eraser')
        return
      }
      if (e.key === '3') {
        st.setTool('select')
        return
      }
      if (e.key === '4') {
        st.setTool('mark')
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (st.tool === 'select' && st.selection) {
          e.preventDefault()
          st.deleteSelection()
        }
        return
      }
      if (e.key === 'Escape') {
        st.setSelection(null)
        st.setMarquee(null)
        st.setDropPreview(null)
        st.setSelectedZone(null)
        st.clearFocus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /* M6-5 全局快捷键：窗口失焦时主进程把按键转发过来，这里只做动作分发。
     窗口聚焦时主进程不转发（渲染层 keydown 已处理），避免一次按键执行两步。 */
  useEffect(() => {
    const a = typeof window !== 'undefined' ? window.api : undefined
    if (!a?.onShortcut) return
    return a.onShortcut((action) => {
      const st = useCanvas.getState()
      if (action === 'undo') st.undo()
      else if (action === 'redo') st.redo()
      else if (action === 'savePlan') st.setPlanDialogOpen(true)
      else if (action === 'tool1') st.setTool('brush')
      else if (action === 'tool2') st.setTool('eraser')
      else if (action === 'tool3') st.setTool('select')
      else if (action === 'tool4') st.setTool('mark')
    })
  }, [])

  const hint =
    tool === 'brush'
      ? '画笔：点格种植，按住可连续画'
      : tool === 'eraser'
        ? '橡皮：点格清除，按住可连续擦'
        : tool === 'select'
          ? '选择：拖出矩形框选 · 框内按住可整块搬移'
          : '标记：拖出虚线规划框 · 仅作标注，不参与判定'

  return (
    <div className="flex h-full flex-col bg-bg text-ink">
      <TopBar area={area} />
      <div className="flex min-h-0 flex-1">
        <SidePanel />
        <main className="flex min-w-0 flex-1 flex-col">
          <CanvasBoard area={area} areaRef={wrapRef} />
          <StatusBar hint={hint} />
        </main>
        <ScorePanel />
      </div>
      <ToastHost />
    </div>
  )
}
