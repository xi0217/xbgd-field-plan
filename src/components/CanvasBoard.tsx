/* ----------------------------------------------------------------------------
 * CanvasBoard.tsx — 画布容器：坐标换算、四工具指针交互、缩放平移
 *
 * 全部交互走一套 pointer 事件（不用 click + mousemove 混搭），原因有三个：
 *   · 触控板/触屏也能用；
 *   · 拖动时能 setPointerCapture，鼠标划出画布也不会丢事件；
 *   · 按下、移动、抬起在同一坐标系里换算，不会出现「按下算 A 格、抬起算 B 格」。
 *
 * 坐标换算的唯一入口是 `pointFromEvent`：取 **变换后的 inner 矩形** 再除以 zoom，
 * 得到未缩放的本地像素，再按 OX / PITCH 落格。这样 50%–200% 缩放下点击都不会错位。
 * --------------------------------------------------------------------------*/

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { OX, OY, PITCH, gridSize } from '@core/gridSpec'
import { clampPoint, rectOf, type Point, type Rect } from '@core/selection'
import { paletteOf } from '@core/cropsLoader'
import { auditScene } from '@core/audit'
import { explainCell, type CellExplanation } from '@core/explain'
import { SCORE_DISCLAIMER, SCORE_DISCLAIMER_LONG } from '@core/weights'
import { useCanvas } from '@state/canvasStore'
import { CellLayer, MarqueeBox, OverlayLayer, ZoneLayer } from './CanvasLayers'

interface Props {
  /** 视口（容器）尺寸。画布可能比它大，这时靠平移查看 */
  area: { w: number; h: number }
  /** 容器尺寸，用来夹住平移量与 tooltip 定位 */
  areaRef: React.RefObject<HTMLDivElement | null>
}

type DragMode = 'paint' | 'erase' | 'marquee' | 'move' | 'pan' | null

export function CanvasBoard({ area, areaRef }: Props) {
  const innerRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ mode: DragMode; start: Point; lastKey: string; panStart: Point; panOrigin: Point } | null>(null)

  const project = useCanvas((s) => s.project)
  const scene = useCanvas((s) => s.project.scenes[s.sceneId])
  const sceneId = useCanvas((s) => s.sceneId)
  const weights = useCanvas((s) => s.project.weights)
  const directPick = useCanvas((s) => s.directPick)
  const variantHighlight = useCanvas((s) => s.variantHighlight)
  const focus = useCanvas((s) => s.focus)
  const cropsData = useCanvas((s) => s.crops)
  const cropsById = useCanvas((s) => s.crops.byId)
  const tool = useCanvas((s) => s.tool)
  const zoom = useCanvas((s) => s.zoom)
  const pan = useCanvas((s) => s.pan)
  const selection = useCanvas((s) => s.selection)
  const marquee = useCanvas((s) => s.marquee)
  const dropPreview = useCanvas((s) => s.dropPreview)
  const selectedZoneId = useCanvas((s) => s.selectedZoneId)

  const plantAt = useCanvas((s) => s.plantAt)
  const markAt = useCanvas((s) => s.markAt)
  const eraseAt = useCanvas((s) => s.eraseAt)
  const setMarquee = useCanvas((s) => s.setMarquee)
  const setSelection = useCanvas((s) => s.setSelection)
  const setDropPreview = useCanvas((s) => s.setDropPreview)
  const setSelectedZone = useCanvas((s) => s.setSelectedZone)
  const moveSelection = useCanvas((s) => s.moveSelection)
  const addZone = useCanvas((s) => s.addZone)
  const setPan = useCanvas((s) => s.setPan)

  const [fillOpen, setFillOpen] = useState(false)
  /** 悬停格 + tooltip 位置。同一格内移动不更新位置，避免每帧 setState */
  const [hover, setHover] = useState<{ x: number; y: number; left: number; top: number } | null>(null)

  const knownCrops = useMemo(() => new Set(cropsById.keys()), [cropsById])

  /* 与右栏面板共用同一个 auditScene：同输入同输出，不会出现「面板说 3 个窗口、画布 higlight 4 个」 */
  const audit = useMemo(
    () =>
      auditScene(project, sceneId, {
        weights,
        knownCrops,
        directPickCells: new Set(directPick),
      }),
    [project, sceneId, weights, knownCrops, directPick],
  )

  /* tooltip 的数据按悬停格现算，只有一格，没必要进 audit */
  const explanation = useMemo(
    () => (hover ? explainCell(scene, hover.x, hover.y, { weights }) : null),
    [hover, scene, weights],
  )

  const pointFromEvent = useCallback(
    (clientX: number, clientY: number): Point => {
      const el = innerRef.current
      if (!el) return { x: 0, y: 0 }
      const r = el.getBoundingClientRect()
      const lx = (clientX - r.left) / zoom
      const ly = (clientY - r.top) / zoom
      return clampPoint(scene, Math.floor((lx - OX) / PITCH), Math.floor((ly - OY) / PITCH))
    },
    [scene, zoom],
  )

  /* 缩放：必须非 passive 才能 preventDefault，否则滚轮会连带滚动整个页面 */
  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const next = (e.deltaY < 0 ? 1.1 : 0.9) * useCanvas.getState().zoom
      useCanvas.getState().setZoom(next)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [areaRef])

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    /* 中键：平移。任何工具下都生效 */
    if (e.button === 1) {
      e.preventDefault()
      drag.current = {
        mode: 'pan',
        start: { x: 0, y: 0 },
        lastKey: '',
        panStart: { x: e.clientX, y: e.clientY },
        panOrigin: pan,
      }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    if (e.button !== 0) return

    const p = pointFromEvent(e.clientX, e.clientY)
    e.currentTarget.setPointerCapture(e.pointerId)
    const key = `${p.x},${p.y}`

    if (tool === 'brush') {
      drag.current = { mode: 'paint', start: p, lastKey: key, panStart: p, panOrigin: p }
      plantAt(p.x, p.y)
      return
    }
    if (tool === 'eraser') {
      drag.current = { mode: 'erase', start: p, lastKey: key, panStart: p, panOrigin: p }
      eraseAt(p.x, p.y)
      return
    }
    if (tool === 'mark') {
      drag.current = { mode: 'marquee', start: p, lastKey: key, panStart: p, panOrigin: p }
      setMarquee(rectOf(p, p))
      return
    }
    if (tool === 'select') {
      /* 已有选区且按在选区里 → 搬移；否则重新框选 */
      if (selection && p.x >= selection.x && p.x < selection.x + selection.cols && p.y >= selection.y && p.y < selection.y + selection.rows) {
        drag.current = { mode: 'move', start: p, lastKey: key, panStart: p, panOrigin: p }
        setDropPreview({ ...selection, x: p.x, y: p.y })
        return
      }
      drag.current = { mode: 'marquee', start: p, lastKey: key, panStart: p, panOrigin: p }
      setSelection(null)
      setMarquee(rectOf(p, p))
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current

    /* 没在拖动时才跟踪悬停：拖动时指针一直在跨格，弹 tooltip 只会碍事 */
    if (!d || !d.mode) {
      const p = pointFromEvent(e.clientX, e.clientY)
      if (!hover || hover.x !== p.x || hover.y !== p.y) {
        const box = areaRef.current?.getBoundingClientRect()
        if (box) {
          const mx = e.clientX - box.left
          const my = e.clientY - box.top
          /* 靠右/靠下时翻到另一侧，否则 tooltip 会被画布边界裁掉 */
          const left = mx + 16 + 214 > box.width ? Math.max(4, mx - 230) : mx + 16
          const top = my + 18 + 150 > box.height ? Math.max(4, my - 158) : my + 18
          setHover({ x: p.x, y: p.y, left, top })
        }
      }
      return
    }

    if (d.mode === 'pan') {
      setPan({ x: d.panOrigin.x + (e.clientX - d.panStart.x), y: d.panOrigin.y + (e.clientY - d.panStart.y) })
      return
    }

    const p = pointFromEvent(e.clientX, e.clientY)

    if (d.mode === 'paint' || d.mode === 'erase') {
      /* 同一个格子只触发一次：拖动时 pointermove 会以帧率刷，不去重会把
         「已同品种」的早返回变成 60 次无用调用，历史合并窗口也会被打碎 */
      const key = `${p.x},${p.y}`
      if (key === d.lastKey) return
      d.lastKey = key
      if (d.mode === 'paint') plantAt(p.x, p.y)
      else eraseAt(p.x, p.y)
      return
    }

    if (d.mode === 'marquee') {
      setMarquee(rectOf(d.start, p))
      return
    }

    if (d.mode === 'move' && selection) {
      const x = Math.min(Math.max(0, p.x - (d.start.x - selection.x)), Math.max(0, scene.cols - selection.cols))
      const y = Math.min(Math.max(0, p.y - (d.start.y - selection.y)), Math.max(0, scene.rows - selection.rows))
      setDropPreview({ x, y, cols: selection.cols, rows: selection.rows })
    }
  }

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    drag.current = null
    if (!d || !d.mode) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)

    if (d.mode === 'marquee') {
      const r = useCanvas.getState().marquee
      if (!r) return
      if (useCanvas.getState().tool === 'mark') {
        /* 点一下 = 给这一格打标；拖出一片 = 建虚线规划框。
           不做这个区分的话，标记工具就只剩「画框」一种用法，
           而刷丰硕/奇异是它的主要用途（原型里点格就能刷）。 */
        if (r.cols === 1 && r.rows === 1) markAt(r.x, r.y)
        else addZone(r)
        setMarquee(null)
        return
      }
      setSelection(r)
      setMarquee(null)
      return
    }

    if (d.mode === 'move') {
      const dest = useCanvas.getState().dropPreview
      if (dest) moveSelection({ x: dest.x, y: dest.y })
      setDropPreview(null)
    }
  }

  const marqueeRect: Rect | null = marquee
  const dragBad = false

  /* 画布尺寸由**数据**决定，不由窗口决定（方案 B）。窗口缩小时 inner 会保持原尺寸、
     超出容器，靠中键平移与 Ctrl+滚轮缩放查看 —— 越界那部分不会被裁掉。 */
  const board = gridSize(scene.cols, scene.rows)
  const overflows =
    area.w > 0 && area.h > 0 && (board.width * zoom > area.w - 12 || board.height * zoom > area.h - 12)

  return (
    <div
      ref={areaRef}
      className="relative min-h-0 flex-1 overflow-hidden p-[14px]"
      style={{ cursor: tool === 'brush' ? 'pointer' : tool === 'eraser' ? 'crosshair' : 'crosshair' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={() => setHover(null)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        ref={innerRef}
        className="relative origin-top-left rounded-md border border-line bg-panel shadow-sm select-none"
        style={{
          width: board.width,
          height: board.height,
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          /* 缩放时边框也跟着缩放会变粗，用 1/zoom 修正描边视觉粗细 */
          outline: 'none',
        }}
      >
        <CellLayer scene={scene} cropsById={cropsById} selection={tool === 'select' ? selection : null} />
        <ZoneLayer zones={scene.zones} selectedId={selectedZoneId} onSelect={setSelectedZone} interactive={tool === 'mark'} />
        <OverlayLayer
          scene={scene}
          hover={hover ? { x: hover.x, y: hover.y } : null}
          channelIssues={audit.channelIssues.map((c) => ({ a: c.a, b: c.b, level: c.result.level === 'error' ? 'error' : 'warn' }))}
          variantCells={variantHighlight ? audit.variants.all : []}
          focus={focus}
        />

        {marqueeRect && <MarqueeBox rect={marqueeRect} bad={dragBad} />}
        {dropPreview && <MarqueeBox rect={dropPreview} bad={false} />}

        {tool === 'select' && selection && !marqueeRect && (
          <SelectionBar rect={selection} fillOpen={fillOpen} setFillOpen={setFillOpen} />
        )}
      </div>

      {hover && explanation && (
        <HoverTip
          info={explanation}
          name={(() => {
            const c = scene.cells[hover.y * scene.cols + hover.x]
            return c?.kind === 'planted' ? (cropsData.byId.get(c.crop)?.name ?? c.crop) : null
          })()}
          left={hover.left}
          top={hover.top}
        />
      )}

      {/* 左下角提示：缩放比例与画布尺寸。画布比窗口大时明说怎么查看，
          否则玩家会以为右下角那几列「丢了」 */}
      <div className="pointer-events-none absolute bottom-2 left-3 text-[10px] text-sub-2">
        {Math.round(zoom * 100)}% · 画布 {scene.cols}×{scene.rows}
        {overflows ? ' · 画布大于窗口：中键拖动平移，Ctrl+滚轮缩放' : zoom !== 1 || pan.x !== 0 || pan.y !== 0 ? ' · 中键拖动平移，Ctrl+滚轮缩放' : ''}
      </div>
    </div>
  )
}

/* ----------------------------------------------------------------------------
 * 选区操作条：胶囊固定在选区右上角内侧
 * 宁可压住一格选中的作物，也不压住选区外的地 —— 玩家正在看的是框外那块地。
 * --------------------------------------------------------------------------*/
function SelectionBar({ rect, fillOpen, setFillOpen }: {
  rect: Rect
  fillOpen: boolean
  setFillOpen: (v: boolean) => void
}) {
  const scene = useCanvas((s) => s.project.scenes[s.sceneId])
  const sceneId = useCanvas((s) => s.sceneId)
  /* 不能写成 useCanvas(s => s.palette())：selector 每次返回新数组，
     zustand 用 Object.is 比较会判定「一直变了」，触发无限重渲染。
     在这里自己 useMemo 是唯一安全的写法。 */
  const cropsData = useCanvas((s) => s.crops)
  const palette = useMemo(
    () => paletteOf(cropsData, sceneId === 'flower' ? 'flower' : 'crop'),
    [cropsData, sceneId],
  )
  const paintCrop = useCanvas((s) => s.paintCrop)
  const setPaintCrop = useCanvas((s) => s.setPaintCrop)
  const fillSelection = useCanvas((s) => s.fillSelection)
  const deleteSelection = useCanvas((s) => s.deleteSelection)
  const markSelection = useCanvas((s) => s.markSelection)
  const setSelection = useCanvas((s) => s.setSelection)
  const showToast = useCanvas((s) => s.showToast)

  const { filled, empty } = (() => {
    let filled = 0
    for (let dy = 0; dy < rect.rows; dy++) {
      for (let dx = 0; dx < rect.cols; dx++) {
        const c = scene.cells[(rect.y + dy) * scene.cols + (rect.x + dx)]
        if (!c || c.kind === 'empty') continue
        filled++
      }
    }
    return { filled, empty: rect.cols * rect.rows - filled }
  })()

  const left = OX + (rect.x + rect.cols) * PITCH - 2
  const top = OY + rect.y * PITCH - 5 + 3

  return (
    <div data-selbar className="absolute z-20" style={{ left, top }} onPointerDown={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-1 rounded-full border border-line bg-panel/95 px-1.5 py-1 shadow-sm backdrop-blur">
        {empty > 0 && (
          <button
            className="rounded-full px-2 py-[3px] text-[10px] text-green hover:bg-green-soft"
            onClick={() => {
              if (filled > 0) {
                fillSelection()
              } else {
                setFillOpen(!fillOpen)
              }
            }}
            title={filled > 0 ? `把选区里空着的 ${empty} 格种满` : '给这片空地选一个作物种满'}
          >
            {filled > 0 ? `补空 ${empty}` : '填充 ▾'}
          </button>
        )}
        {filled > 0 && sceneId === 'crop' && (
          <>
            <button className="rounded-full px-1.5 py-[3px] text-[10px] text-[#96700f] hover:bg-amber-soft" onClick={() => markSelection('big')} title="把选区里的作物全部标成丰硕">
              丰
            </button>
            <button className="rounded-full px-1.5 py-[3px] text-[10px] text-purple hover:bg-purple-soft" onClick={() => markSelection('odd')} title="把选区里的作物全部标成奇异">
              异
            </button>
          </>
        )}
        {filled > 0 && (
          <button className="rounded-full px-2 py-[3px] text-[10px] text-red hover:bg-red-soft" onClick={deleteSelection} title="删除选区内的作物（Delete 键可直接删）">
            删除
          </button>
        )}
        {filled === 0 && (
          <button className="rounded-full px-1.5 py-[3px] text-[10px] text-sub-2 hover:bg-line/40" onClick={() => setSelection(null)} title="取消选区（Esc）">
            ✕
          </button>
        )}
      </div>

      {fillOpen && filled === 0 && (
        <div className="mt-1 w-[188px] rounded-md border border-line bg-panel p-1.5 shadow-md">
          <div className="px-1 pb-1 text-[10px] text-sub-2">
            填充{palette.length === 0 ? '（当前场景暂无品种）' : ''}
          </div>
          <div className="grid grid-cols-2 gap-1">
            {palette.map((c) => (
              <button
                key={c.id}
                className={`flex items-center gap-1 rounded px-1.5 py-1 text-left text-[10.5px] hover:bg-green-soft ${
                  c.id === paintCrop ? 'bg-green-soft text-green' : ''
                }`}
                onClick={() => {
                  setPaintCrop(c.id)
                  setFillOpen(false)
                  /* zustand 的 set 是同步的，下一行读 paintCrop 时已经是新品种 */
                  fillSelection()
                }}
                title={c.name}
              >
                <span className="inline-block h-2 w-2 shrink-0 rounded-sm" style={{ background: `hsl(${(c.id.length * 47) % 360} 42% 80%)` }} />
                {c.name}
              </button>
            ))}
          </div>
          {palette.length === 0 && (
            <div className="px-1 pb-1 text-[10px] leading-relaxed text-sub-2">花卉 3 条要等 M7 入库</div>
          )}
          <div className="mt-1 border-t border-line px-1 pt-1 text-right">
            <button className="text-[10px] text-sub hover:text-ink" onClick={() => setFillOpen(false)}>
              取消
            </button>
          </div>
        </div>
      )}
      {fillOpen && filled > 0 && (
        <div className="mt-1 rounded border border-line bg-panel p-1.5 text-[10px] text-sub-2">
          选区里还有作物，只补空；不需要选品种
          <button className="ml-2 text-green" onClick={() => { setFillOpen(false); showToast('点「补空」直接填满空格', 'info') }}>知道了</button>
        </div>
      )}
    </div>
  )
}

/* ----------------------------------------------------------------------------
 * HoverTip — 悬停格的「为什么是这个数」（M4-2）
 *
 * 面板给的是整片田的平均值，玩家真正要改的往往是一两格。
 * 这个卡片回答三件事：这格现在多少、周围是什么、该往哪调。
 * 数字与面板同源（score.ts），这里只负责把 explain.ts 的结果排好。
 * --------------------------------------------------------------------------*/
function HoverTip({ info, name, left, top }: {
  info: CellExplanation
  name: string | null
  left: number
  top: number
}) {
  const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`
  const badge =
    info.verdict === 'good'
      ? { text: '达标', cls: 'bg-green-soft text-green' }
      : info.verdict === 'fair'
        ? { text: '一般', cls: 'bg-amber-soft text-amber' }
        : info.verdict === 'poor'
          ? { text: '偏低', cls: 'bg-red-soft text-red' }
          : { text: '无作物', cls: 'bg-line text-sub' }

  return (
    <div
      data-hovertip
      className="pointer-events-none absolute z-30 w-[214px] rounded-md border border-line bg-panel/97 p-2 shadow-md"
      style={{ left, top }}
    >
      <div className="flex items-baseline justify-between gap-1">
        <span className="truncate text-[11px] font-medium">{name ?? (info.kind === 'pit' ? '坑位' : '空地')}</span>
        <span className={`shrink-0 rounded-full px-1.5 py-[1px] text-[9px] ${badge.cls}`}>{badge.text}</span>
      </div>
      <div className="text-[9px] text-sub-2">
        ({info.x},{info.y})
        {info.kind === 'planted' && ` · 邻居 ${info.neighborSlots} 位 · 同类 ${info.sameCount} · 异种 ${info.diffKinds.length}`}
      </div>

      {info.kind === 'planted' && (
        <div className="mt-1 grid grid-cols-2 gap-1">
          <div className="rounded border border-line bg-bg/50 px-1 py-0.5">
            <div className="text-[8.5px] text-sub-2">丰硕</div>
            <div className="text-[12px] font-medium text-[#96700f]">{pct(info.pBig)}</div>
          </div>
          <div className="rounded border border-line bg-bg/50 px-1 py-0.5">
            <div className="text-[8.5px] text-sub-2">奇异</div>
            <div className="text-[12px] font-medium text-purple">{pct(info.pOdd)}</div>
          </div>
        </div>
      )}

      <ul className="mt-1 space-y-0.5">
        {info.reasons.slice(0, 4).map((r, k) => (
          <li
            key={k}
            className={`flex gap-1 text-[9.5px] leading-snug ${
              r.tone === 'boost' ? 'text-green' : r.tone === 'drag' ? 'text-red' : 'text-sub'
            }`}
          >
            <span className="shrink-0">{r.tone === 'boost' ? '↑' : r.tone === 'drag' ? '↓' : '·'}</span>
            <span className="flex-1">{r.text}</span>
          </li>
        ))}
      </ul>

      {info.kind === 'planted' && (
        <div className="mt-1 border-t border-line pt-0.5 text-[8.5px] text-sub-2" title={SCORE_DISCLAIMER_LONG}>
          {SCORE_DISCLAIMER}
        </div>
      )}
    </div>
  )
}
