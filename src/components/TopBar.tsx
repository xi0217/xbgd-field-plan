/* ----------------------------------------------------------------------------
 * TopBar.tsx — 场景 Tab、撤销/重做、缩放
 * --------------------------------------------------------------------------*/

import { useState } from 'react'
import { useCanvas } from '@state/canvasStore'
import { PlanPanel } from './PlanPanel'

export function TopBar({ spec }: { spec: { cols: number; rows: number } }) {
  const [planOpen, setPlanOpen] = useState(false)
  const sceneId = useCanvas((s) => s.sceneId)
  const setScene = useCanvas((s) => s.setScene)
  const undo = useCanvas((s) => s.undo)
  const redo = useCanvas((s) => s.redo)
  const undoLen = useCanvas((s) => s.undoStack.length)
  const redoLen = useCanvas((s) => s.redoStack.length)
  const zoom = useCanvas((s) => s.zoom)
  const setZoom = useCanvas((s) => s.setZoom)
  const setPan = useCanvas((s) => s.setPan)

  return (
    <header className="flex h-10 shrink-0 items-center gap-1 border-b border-line bg-panel px-2.5">
      <button
        onClick={() => setScene('crop')}
        className={`rounded-t border px-2.5 py-1 text-[12px] transition ${
          sceneId === 'crop'
            ? 'border-green-line bg-green-soft font-medium text-green'
            : 'border-transparent text-sub hover:border-line hover:text-ink'
        }`}
      >
        作物田
      </button>
      <button
        onClick={() => setScene('flower')}
        className={`rounded-t border px-2.5 py-1 text-[12px] transition ${
          sceneId === 'flower'
            ? 'border-green-line bg-green-soft font-medium text-green'
            : 'border-transparent text-sub hover:border-line hover:text-ink'
        }`}
        title="花田：花卉数据与杂交判定在 M7 接入，现在可以摆放与规划"
      >
        花田
      </button>

      <div className="ml-2 flex items-center gap-0.5 border-l border-line pl-2">
        <button
          onClick={undo}
          disabled={undoLen === 0}
          className="rounded px-1.5 py-1 text-[13px] text-sub transition hover:bg-line/40 hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent"
          title={`撤销（Ctrl+Z）· 还有 ${undoLen} 步`}
        >
          ↶
        </button>
        <button
          onClick={redo}
          disabled={redoLen === 0}
          className="rounded px-1.5 py-1 text-[13px] text-sub transition hover:bg-line/40 hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent"
          title={`重做（Ctrl+Shift+Z）· 还有 ${redoLen} 步`}
        >
          ↷
        </button>
      </div>

      <button
        onClick={() => setPlanOpen(!planOpen)}
        className={`ml-2 rounded border px-2 py-0.5 text-[11px] transition ${
          planOpen ? 'border-green-line bg-green-soft text-green' : 'border-line text-sub hover:border-line-2 hover:text-ink'
        }`}
        title="方案库：保存/载入整张画布（Ctrl+Z 可退回载入）"
      >
        方案
      </button>
      {planOpen && <PlanPanel onClose={() => setPlanOpen(false)} />}

      <div className="ml-auto flex items-center gap-1 text-[11px] text-sub">
        <button
          className="rounded px-1.5 py-0.5 hover:bg-line/40"
          onClick={() => setZoom(zoom - 0.1)}
          title="缩小（Ctrl+滚轮）"
        >
          −
        </button>
        <span className="w-9 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
        <button className="rounded px-1.5 py-0.5 hover:bg-line/40" onClick={() => setZoom(zoom + 0.1)} title="放大（Ctrl+滚轮）">
          +
        </button>
        <button
          className="ml-1 rounded px-1.5 py-0.5 text-[10px] text-sub-2 hover:bg-line/40"
          onClick={() => {
            /* 复位要连平移到一起重置。只清缩放会留下一个偏移的画布，
               玩家会以为「复位坏了」而不是「平移还在」 */
            setZoom(1)
            setPan({ x: 0, y: 0 })
          }}
          title="缩放回到 100%，并清除平移"
        >
          复位
        </button>
        <span className="ml-2 text-sub-2">
          {spec.cols}×{spec.rows}
        </span>
      </div>
    </header>
  )
}

export function StatusBar({ hint }: { hint: string }) {
  const sceneId = useCanvas((s) => s.sceneId)
  const scene = useCanvas((s) => s.project.scenes[s.sceneId])
  const tool = useCanvas((s) => s.tool)
  const selection = useCanvas((s) => s.selection)

  const selText = selection ? `选区 ${selection.cols}×${selection.rows}` : ''

  return (
    <footer className="flex h-7 shrink-0 items-center gap-3 border-t border-line bg-panel px-2.5 text-[10.5px] text-sub">
      <span className="text-sub-2">{hint}</span>
      {selText && (
        <>
          <span className="text-line-2">|</span>
          <span>{selText}</span>
        </>
      )}
      <span className="ml-auto text-sub-2">{sceneId === 'crop' ? '作物田' : '花田'} · {scene.cols}×{scene.rows} = {scene.cols * scene.rows} 格</span>
      <span className="text-line-2">|</span>
      <span className="text-sub-2">估算值 · 非官方数据</span>
      <span className="sr-only">{tool}</span>
    </footer>
  )
}
