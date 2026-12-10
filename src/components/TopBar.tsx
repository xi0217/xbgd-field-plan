/* ----------------------------------------------------------------------------
 * TopBar.tsx — 场景 Tab、撤销/重做、方案库、自动布局、文件与窗口、缩放
 * --------------------------------------------------------------------------*/

import { useEffect, useState } from 'react'
import { FLOWER_TAB_ENABLED, isSceneSelectable } from '@core/types'
import { gridSize } from '@core/gridSpec'
import { useCanvas } from '@state/canvasStore'
import { PlanPanel } from './PlanPanel'
import { LayoutPanel } from './LayoutPanel'
import {
  alwaysOnTop,
  clearRecentDocuments,
  loadCropOverrides,
  openDocument,
  recentDocuments,
  revealCropData,
  saveDocument,
  toggleAlwaysOnTop,
} from '@state/docIO'
import type { RecentEntry } from '../env'

export function TopBar({ area }: { area: { w: number; h: number } }) {
  const sceneId = useCanvas((s) => s.sceneId)
  /* 画布尺寸从数据读，不再由窗口算（方案 B）：窗口缩小时画布不跟着缩，
     顶栏写的必须是真实画布大小，否则玩家会以为缩窗口把田裁掉了 */
  const canvasCols = useCanvas((s) => s.project.scenes.crop.cols)
  const canvasRows = useCanvas((s) => s.project.scenes.crop.rows)
  const setScene = useCanvas((s) => s.setScene)
  const undo = useCanvas((s) => s.undo)
  const redo = useCanvas((s) => s.redo)
  const undoLen = useCanvas((s) => s.undoStack.length)
  const redoLen = useCanvas((s) => s.redoStack.length)
  const zoom = useCanvas((s) => s.zoom)
  const setZoom = useCanvas((s) => s.setZoom)
  const setPan = useCanvas((s) => s.setPan)
  const planOpen = useCanvas((s) => s.planDialogOpen)
  const setPlanOpen = useCanvas((s) => s.setPlanDialogOpen)
  const showToast = useCanvas((s) => s.showToast)

  const [layoutOpen, setLayoutOpen] = useState(false)
  const [fileOpen, setFileOpen] = useState(false)
  const [recent, setRecent] = useState<RecentEntry[]>([])
  const [onTop, setOnTop] = useState(false)

  const refreshRecent = () => {
    void recentDocuments().then(setRecent)
  }
  useEffect(() => {
    refreshRecent()
    void alwaysOnTop().then(setOnTop)
  }, [])

  const menuBtn =
    'w-full rounded px-2 py-1.5 text-left text-[11px] text-sub transition hover:bg-line/40 hover:text-ink'

  return (
    <header className="relative flex h-10 shrink-0 items-center gap-1 border-b border-line bg-panel px-2.5">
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
      {/* M7 之前花田只留一个灰掉的入口：点了只提示，不切场景。
          数据层的 setScene('flower') / 场景隔离 / 两个 scene key 全部保留，见 core/types.ts。 */}
      <button
        onClick={() => {
          if (!isSceneSelectable('flower')) {
            showToast('花田功能后续开放（M7）：花卉数据、调色板与杂交判定尚未接入', 'warn')
            return
          }
          setScene('flower')
        }}
        aria-disabled={!isSceneSelectable('flower')}
        className={`rounded-t border px-2.5 py-1 text-[12px] transition ${
          !isSceneSelectable('flower')
            ? 'cursor-not-allowed border-transparent text-sub-2 opacity-55'
            : sceneId === 'flower'
              ? 'border-green-line bg-green-soft font-medium text-green'
              : 'border-transparent text-sub hover:border-line hover:text-ink'
        }`}
        title={
          FLOWER_TAB_ENABLED
            ? '花田：不占耕地'
            : '花田功能后续开放（M7）：现在不可选中'
        }
      >
        花田
        {!FLOWER_TAB_ENABLED && <span className="ml-1 text-[9px] text-sub-2">待开放</span>}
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

      {/* M5 自动布局入口 */}
      <button
        onClick={() => setLayoutOpen(true)}
        className="ml-2 rounded border border-green-line bg-green-soft px-2 py-0.5 text-[11px] font-medium text-green transition hover:brightness-95"
        title="自动生成奇异 / 丰硕 / 果王布局，或盖一块 3×3 模板"
      >
        自动布局
      </button>
      {layoutOpen && <LayoutPanel onClose={() => setLayoutOpen(false)} />}

      <button
        onClick={() => setPlanOpen(!planOpen)}
        className={`ml-1 rounded border px-2 py-0.5 text-[11px] transition ${
          planOpen ? 'border-green-line bg-green-soft text-green' : 'border-line text-sub hover:border-line-2 hover:text-ink'
        }`}
        title="方案库：保存/载入整张画布（Ctrl+S，Ctrl+Z 可退回载入）"
      >
        方案
      </button>
      {planOpen && <PlanPanel onClose={() => setPlanOpen(false)} />}

      {/* M6 文件 / 最近打开 / 置顶 */}
      <div className="relative ml-1">
        <button
          onClick={() => {
            setFileOpen(!fileOpen)
            if (!fileOpen) refreshRecent()
          }}
          className={`rounded border px-2 py-0.5 text-[11px] transition ${
            fileOpen ? 'border-green-line bg-green-soft text-green' : 'border-line text-sub hover:border-line-2 hover:text-ink'
          }`}
          title="布局文件另存 / 打开 / 最近打开 / 窗口置顶"
        >
          文件 ▾
        </button>
        {fileOpen && (
          <div className="absolute left-0 top-9 z-40 w-[248px] rounded-md border border-line bg-panel p-1.5 shadow-lg">
            <button
              className={menuBtn}
              onClick={async () => {
                const r = await saveDocument()
                if (!r.ok && r.message !== '已取消保存') showToast(r.message, 'warn')
                if (r.recent) setRecent(r.recent)
                refreshRecent()
              }}
            >
              另存为文件（.json）
            </button>
            <button
              className={menuBtn}
              onClick={async () => {
                const r = await openDocument()
                if (!r.ok && r.message !== '已取消打开') showToast(r.message, 'warn')
                refreshRecent()
                setFileOpen(false)
              }}
            >
              打开布局…
            </button>
            <div className="my-1 border-t border-line" />
            <button
              className={menuBtn}
              title="打开 %APPDATA%\XbgdFieldPlan\data\crops.json，新增 / 覆盖作物；内置作物不必复制进来"
              onClick={async () => {
                const r = await revealCropData()
                showToast(r.message, r.ok ? 'info' : 'warn')
                setFileOpen(false)
              }}
            >
              编辑作物数据（外置 JSON）…
            </button>
            <button
              className={menuBtn}
              title="改完 crops.json 不必重启，点这里立刻合并；重启也会自动加载"
              onClick={async () => {
                const r = await loadCropOverrides({ quiet: true })
                showToast(r.message || '作物数据已重新载入（无变化）', r.ok ? 'info' : 'warn')
                setFileOpen(false)
              }}
            >
              重新载入作物数据
            </button>
            <div className="mt-1 border-t border-line px-2 pt-1.5 text-[9.5px] text-sub-2">
              最近打开（最多 10 条）
            </div>
            <div className="max-h-[180px] overflow-auto">
              {recent.length === 0 && <div className="px-2 py-1.5 text-[10px] text-sub-2">还没有记录</div>}
              {recent.map((e) => (
                <button
                  key={e.path}
                  className={`${menuBtn} truncate`}
                  title={e.path}
                  onClick={async () => {
                    const r = await openDocument(e.path)
                    if (!r.ok) showToast(r.message, 'warn')
                    refreshRecent()
                    setFileOpen(false)
                  }}
                >
                  {e.name}
                </button>
              ))}
            </div>
            {recent.length > 0 && (
              <button
                className={`${menuBtn} text-sub-2`}
                onClick={async () => {
                  setRecent(await clearRecentDocuments())
                }}
              >
                清空最近记录
              </button>
            )}
            <div className="mt-1 border-t border-line pt-1">
              <button
                className={menuBtn}
                onClick={async () => {
                  setOnTop(await toggleAlwaysOnTop())
                }}
                title="小窗对照游戏时把规划器压在最上层"
              >
                {onTop ? '✓ 窗口已置顶（点击取消）' : '窗口置顶'}
              </button>
            </div>
          </div>
        )}
      </div>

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
        <button
          className="ml-0.5 rounded px-1.5 py-0.5 text-[10px] text-sub-2 hover:bg-line/40"
          onClick={() => {
            /* 适应窗口：画布是数据、窗口是视口，两者尺寸不必相等。
               缩窗口之后画布可能比窗口大，一键缩放到能看全整张田，
               免得玩家以为右下角那几列被裁掉了。只缩不放（上限 100%），
               小画布硬撑到满屏反而糊。 */
            if (!area.w || !area.h) return
            const { width, height } = gridSize(canvasCols, canvasRows)
            const availW = Math.max(1, area.w - 28)
            const availH = Math.max(1, area.h - 28)
            setZoom(Math.min(1, availW / width, availH / height))
            setPan({ x: 0, y: 0 })
            showToast(`已缩放到 ${Math.round(Math.min(1, availW / width, availH / height) * 100)}%，可看全整张画布`, 'info')
          }}
          title="缩放到能看全整张画布（只缩不放）"
        >
          适应
        </button>
        <span className="ml-2 text-sub-2" title="画布尺寸（由数据决定，不随窗口缩小）">
          画布 {canvasCols}×{canvasRows}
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
