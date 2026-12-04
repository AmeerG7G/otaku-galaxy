import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import {
  Alert,
  Button,
  Flex,
  InputNumber,
  Popconfirm,
  Segmented,
  Slider,
  Spin,
  Switch,
  Tag,
  Tooltip,
  Typography,
  theme,
} from 'antd'
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  PlusOutlined,
  RedoOutlined,
  UndoOutlined,
  VerticalAlignBottomOutlined,
  VerticalAlignTopOutlined,
} from '@ant-design/icons'
import type {
  AdminBanner,
  BannerElementKind,
  BannerLayout,
  BannerLayoutElement,
} from '../../types/banners'
import { resolveMediaUrl } from '../../utils/media'
import BannerCanvas from './BannerCanvas'
import {
  BANNER_CANVAS,
  DEFAULT_FONT_SIZE,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  MIN_ELEMENT_SIZE,
  defaultLayout,
  elementRect,
  layoutViolation,
  missingKinds,
  newTextElement,
  paintOrder,
  resolveRect,
  roundLayout,
  textOf,
  withElement,
} from './geometry'
import type { Rect } from './geometry'

/**
 * محرّر التصميم الحرّ للبنر (STEP 93) — للّوحة الكبيرة والشريط الترويجي.
 *
 * - المسؤول يسحب كل عنصر ويحجّمه بمقابض، أو يكتب أرقامه بدقّة، ويرتّب طبقاته
 *   ويخفي ما يشاء. لا قوالب ولا مواضع جاهزة.
 * - المعاينة تتكيّف مع المساحة المتاحة تلقائياً (لا اختيار جهاز): اللوحة ثابتة
 *   النسبة، تُكبَّر لتملأ العرض المتاح، والتطبيق يرسمها بالنسبة نفسها.
 * - [CRITICAL] تحكّمٌ إبداعيٌّ كامل (المالك، 2026-12-03، المراجعة الثانية):
 *   النصّ يتحرّك فوق الصورة وخلفها بحرّية، ومن فوق مَن تحدّده الطبقات. الحركة
 *   لا تُرفض ولا تُزاح عن الصورة — تُحصر في حدود اللوحة وحدها ([resolveRect]).
 *   الخادم والتطبيق يفحصان الشكل والحدود نفسها.
 */

const KIND_LABELS: Record<BannerElementKind, string> = {
  image: 'الصورة',
  title: 'العنوان',
  subtitle: 'السطر الثاني',
  cta: 'زرّ «تسوّق الآن»',
}

type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
const CORNERS: Handle[] = ['nw', 'ne', 'sw', 'se']
const EDGES: Handle[] = ['n', 's', 'e', 'w']

interface Drag {
  pointerId: number
  kind: BannerElementKind
  handle: Handle | null
  startX: number
  startY: number
  start: Rect
  last: Rect
  base: BannerLayout
}

interface History {
  past: BannerLayout[]
  present: BannerLayout | null
  future: BannerLayout[]
}

const WIDE_MIN = 880
const PANEL_WIDTH = 340
const STAGE_MARGIN = 18

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const update = () => setWidth(node.getBoundingClientRect().width)
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

function useViewportHeight() {
  const [height, setHeight] = useState(() => (typeof window === 'undefined' ? 800 : window.innerHeight))
  useEffect(() => {
    const update = () => setHeight(window.innerHeight)
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return height
}

function useCoarsePointer() {
  const [coarse, setCoarse] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches,
  )
  useEffect(() => {
    const query = window.matchMedia?.('(pointer: coarse)')
    if (!query) return
    const update = () => setCoarse(query.matches)
    query.addEventListener?.('change', update)
    return () => query.removeEventListener?.('change', update)
  }, [])
  return coarse
}

function resizeRect(start: Rect, handle: Handle, dx: number, dy: number, lockAspect: boolean): Rect {
  const east = handle.includes('e')
  const west = handle.includes('w')
  const south = handle.includes('s')
  const north = handle.includes('n')
  let width = start.width + (east ? dx : west ? -dx : 0)
  let height = start.height + (south ? dy : north ? -dy : 0)
  if (lockAspect && (east || west) && (north || south)) {
    const k = Math.max(width / start.width, height / start.height)
    width = start.width * k
    height = start.height * k
  }
  width = Math.max(MIN_ELEMENT_SIZE, width)
  height = Math.max(MIN_ELEMENT_SIZE, height)
  return {
    left: west ? start.left + start.width - width : start.left,
    top: north ? start.top + start.height - height : start.top,
    width,
    height,
  }
}

const HANDLE_CURSOR: Record<Handle, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
}

function handlePosition(handle: Handle, rect: { width: number; height: number }) {
  const x = handle.includes('w') ? 0 : handle.includes('e') ? rect.width : rect.width / 2
  const y = handle.includes('n') ? 0 : handle.includes('s') ? rect.height : rect.height / 2
  return { x, y }
}

export interface BannerLayoutEditorProps {
  banner: AdminBanner
  saving: boolean
  /** `null` = إزالة التصميم الحرّ والعودة للشكل القائم. */
  onSave: (layout: BannerLayout | null) => void
  onCancel: () => void
}

export default function BannerLayoutEditor({ banner, saving, onSave, onCancel }: BannerLayoutEditorProps) {
  const placement = banner.placement
  const canvas = BANNER_CANVAS[placement]
  const imageSrc = resolveMediaUrl(banner.imageUrl)
  const saved = banner.layout ?? null

  const { token } = theme.useToken()
  const [rootRef, rootWidth] = useElementWidth<HTMLDivElement>()
  const viewportHeight = useViewportHeight()
  const coarse = useCoarsePointer()

  // نسبة الصورة الطبيعية — تلميحٌ لقفل النسبة عند التحجيم ولنقطة الانطلاق.
  // تُقرأ من الصورة في المتصفح (العرض والارتفاع لا يحتاجان CORS).
  const [aspect, setAspect] = useState<number | null>(
    () => saved?.elements.find((e) => e.kind === 'image')?.aspect ?? (imageSrc ? null : 1),
  )
  const [imageFailed, setImageFailed] = useState(!imageSrc)
  const [history, setHistory] = useState<History>({ past: [], present: saved, future: [] })
  const [selected, setSelected] = useState<BannerElementKind | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [dragging, setDragging] = useState<BannerElementKind | null>(null)
  const drag = useRef<Drag | null>(null)
  const noticeTimer = useRef<number | undefined>(undefined)

  // نقطة الانطلاق حين لا تصميم محفوظ: الشكل القائم تقريباً.
  const fallback = useMemo(() => (aspect === null ? null : defaultLayout(banner, aspect)), [aspect, banner])
  const layout = history.present ?? fallback

  useEffect(() => {
    if (!imageSrc) return
    const image = new Image()
    image.onload = () => {
      if (image.naturalWidth > 0 && image.naturalHeight > 0) {
        setAspect(image.naturalWidth / image.naturalHeight)
      } else {
        setAspect((current) => current ?? 1)
      }
    }
    image.onerror = () => {
      setImageFailed(true)
      setAspect((current) => current ?? 1)
    }
    image.src = imageSrc
  }, [imageSrc])


  // ═══════════ المقياس: اللوحة تملأ المساحة المتاحة ═══════════
  const wide = rootWidth >= WIDE_MIN
  const stageWidth = Math.max(0, wide ? rootWidth - PANEL_WIDTH - 16 : rootWidth)
  const maxCanvasHeight = wide
    ? Math.min(viewportHeight * 0.62, 560)
    : Math.max(140, Math.min(viewportHeight * 0.4, 360))
  const scale = Math.max(
    0.1,
    Math.min((stageWidth - 2 * STAGE_MARGIN) / canvas.width, (maxCanvasHeight - 2 * STAGE_MARGIN) / canvas.height),
  )
  const cardWidth = canvas.width * scale
  const cardHeight = canvas.height * scale
  const stageHeight = cardHeight + 2 * STAGE_MARGIN
  const originX = Math.max(STAGE_MARGIN, (stageWidth - cardWidth) / 2)
  const originY = STAGE_MARGIN

  const flash = useCallback((text: string) => {
    setNotice(text)
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(null), 2600)
  }, [])
  useEffect(() => () => window.clearTimeout(noticeTimer.current), [])

  // ═══════════ التاريخ ═══════════
  const commit = useCallback(
    (next: BannerLayout) => {
      setHistory((h) => {
        const before = h.present ?? fallback
        return before
          ? { past: [...h.past.slice(-49), before], present: next, future: [] }
          : { past: [], present: next, future: [] }
      })
    },
    [fallback],
  )
  const replace = useCallback((next: BannerLayout) => {
    setHistory((h) => ({ ...h, present: next }))
  }, [])
  const undo = useCallback(() => {
    setHistory((h) =>
      h.past.length === 0
        ? h
        : {
            past: h.past.slice(0, -1),
            present: h.past[h.past.length - 1]!,
            future: h.present ? [h.present, ...h.future] : h.future,
          },
    )
  }, [])
  const redo = useCallback(() => {
    setHistory((h) =>
      h.future.length === 0 || !h.present
        ? h
        : { past: [...h.past, h.present], present: h.future[0]!, future: h.future.slice(1) },
    )
  }, [])

  const selectedElement = layout?.elements.find((e) => e.kind === selected) ?? null
  // ما يُرسل هو ما يُفحص ويُعرض حكمه.
  const outgoing = useMemo(() => (layout ? roundLayout(layout) : null), [layout])
  const violation = outgoing ? layoutViolation(outgoing, placement) : null
  // roundLayout يرتّب المفاتيح ترتيباً واحداً — JSONB في الخادم يعيد ترتيبها.
  const savedJson = useMemo(() => JSON.stringify(saved ? roundLayout(saved) : null), [saved])
  const dirty = outgoing !== null && JSON.stringify(outgoing) !== savedJson

  /** يضع [kind] في [proposed] محصوراً في حدود اللوحة — التداخل حرّ. */
  const placeElement = (
    base: BannerLayout,
    kind: BannerElementKind,
    proposed: Rect,
    mode: 'commit' | 'replace',
  ): Rect => {
    const { rect } = resolveRect(placement, kind, proposed)
    const next = withElement(base, kind, { x: rect.left, y: rect.top, w: rect.width, h: rect.height })
    if (mode === 'commit') commit(next)
    else replace(next)
    return rect
  }

  const patchElement = (kind: BannerElementKind, patch: Partial<BannerLayoutElement>) => {
    if (!layout) return
    const next = withElement(layout, kind, patch)
    const why = layoutViolation(next, placement)
    if (why) {
      flash(why.message)
      return
    }
    commit(next)
  }

  const setRectField = (field: 'x' | 'y' | 'w' | 'h', value: number | null) => {
    if (!layout || !selectedElement || value === null || !Number.isFinite(value)) return
    const current = elementRect(selectedElement)
    const proposed = { ...current }
    if (field === 'x') proposed.left = value
    if (field === 'y') proposed.top = value
    if (field === 'w') proposed.width = value
    if (field === 'h') proposed.height = value
    const locked = selectedElement.kind === 'image' && selectedElement.fit !== 'fill'
    if (locked && field === 'w') proposed.height = value / (selectedElement.w / selectedElement.h)
    if (locked && field === 'h') proposed.width = value * (selectedElement.w / selectedElement.h)
    placeElement(layout, selectedElement.kind, proposed, 'commit')
  }

  const reorder = (kind: BannerElementKind, to: 'up' | 'down' | 'top' | 'bottom') => {
    if (!layout) return
    const order = paintOrder(layout.elements).map((e) => e.kind)
    const index = order.indexOf(kind)
    order.splice(index, 1)
    const target =
      to === 'top' ? order.length : to === 'bottom' ? 0 : to === 'up' ? Math.min(order.length, index + 1) : Math.max(0, index - 1)
    order.splice(target, 0, kind)
    commit({
      ...layout,
      elements: layout.elements.map((el) => ({ ...el, z: order.indexOf(el.kind) })),
    })
  }

  const addElement = (kind: BannerElementKind) => {
    if (!layout) return
    if (kind === 'image') {
      if (aspect === null) return
      const fresh = defaultLayout(banner, aspect).elements.find((e) => e.kind === 'image')!
      commit({ ...layout, elements: [...layout.elements, { ...fresh, z: 0 }] })
    } else {
      commit({ ...layout, elements: [...layout.elements, newTextElement(layout, placement, kind)] })
    }
    setSelected(kind)
  }

  const resetToDefault = () => {
    if (aspect === null) return
    commit(defaultLayout(banner, aspect))
    setSelected(null)
  }

  // ═══════════ السحب والتحجيم ═══════════
  const beginDrag = (event: ReactPointerEvent, kind: BannerElementKind, handle: Handle | null) => {
    if (!layout || event.button > 0) return
    const element = layout.elements.find((e) => e.kind === kind)
    if (!element) return
    event.preventDefault()
    event.stopPropagation()
    stageRef.current?.setPointerCapture?.(event.pointerId)
    stageRef.current?.focus({ preventScroll: true })
    setSelected(kind)
    setDragging(kind)
    const start = elementRect(element)
    drag.current = {
      pointerId: event.pointerId,
      kind,
      handle,
      startX: event.clientX,
      startY: event.clientY,
      start,
      last: start,
      base: layout,
    }
    commit(layout) // نقطة تراجعٍ واحدة لكل سحبة
  }

  const moveDrag = (event: ReactPointerEvent) => {
    const d = drag.current
    if (!d || d.pointerId !== event.pointerId) return
    const dx = (event.clientX - d.startX) / scale
    const dy = (event.clientY - d.startY) / scale
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
    const element = d.base.elements.find((e) => e.kind === d.kind)!
    const proposed = d.handle
      ? resizeRect(d.start, d.handle, dx, dy, d.kind === 'image' && element.fit !== 'fill')
      : { ...d.start, left: d.start.left + dx, top: d.start.top + dy }
    d.last = placeElement(d.base, d.kind, proposed, 'replace')
  }

  const endDrag = (event: ReactPointerEvent) => {
    const d = drag.current
    if (!d || d.pointerId !== event.pointerId) return
    stageRef.current?.releasePointerCapture?.(event.pointerId)
    drag.current = null
    setDragging(null)
  }

  const onKeyDown = (event: ReactKeyboardEvent) => {
    const target = event.target as HTMLElement
    if (target.closest('input, textarea, [contenteditable="true"]')) return
    const mod = event.ctrlKey || event.metaKey
    if (mod && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      if (event.shiftKey) redo()
      else undo()
      return
    }
    if (mod && event.key.toLowerCase() === 'y') {
      event.preventDefault()
      redo()
      return
    }
    if (!layout || !selectedElement) return
    const step = event.shiftKey ? 10 : 1
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }
    const move = moves[event.key]
    if (move) {
      event.preventDefault()
      const current = elementRect(selectedElement)
      placeElement(layout, selectedElement.kind, { ...current, left: current.left + move[0], top: current.top + move[1] }, 'commit')
    } else if (event.key === 'Escape') {
      setSelected(null)
    }
  }

  const stageRef = useRef<HTMLDivElement>(null)

  const textFor = (kind: BannerElementKind) => textOf(banner, kind)
  // مقابض اللمس أكبر هدفاً لا أكبر رسماً؛ وعلى العنصر الصغير تُصغَّر أهدافها
  // وتبقى الزوايا وحدها، فيبقى وسطه قابلاً للسحب ولا تغطّيه المقابض.
  const selectedScreen = selectedElement
    ? Math.min(selectedElement.w, selectedElement.h) * scale
    : Infinity
  const baseHit = coarse ? 36 : 22
  const compact = selectedScreen < baseHit * 2.4
  const hitSize = compact ? Math.max(14, Math.min(baseHit, selectedScreen / 2.4)) : baseHit
  const handleSize = Math.min(coarse ? 13 : 10, hitSize)

  const header = (
    <Flex gap={8} wrap align="center" justify="space-between">
      <Flex gap={6} wrap>
        <Tooltip title="تراجع (Ctrl+Z)">
          <Button aria-label="تراجع" icon={<UndoOutlined />} disabled={history.past.length === 0} onClick={undo} />
        </Tooltip>
        <Tooltip title="إعادة (Ctrl+Y)">
          <Button aria-label="إعادة" icon={<RedoOutlined />} disabled={history.future.length === 0} onClick={redo} />
        </Tooltip>
        <Popconfirm
          title="البدء من الشكل الحالي؟"
          description="يعيد العناصر إلى ما يراه الزبائن الآن. يمكن التراجع."
          okText="نعم"
          cancelText="لا"
          onConfirm={resetToDefault}
        >
          <Button disabled={aspect === null}>البدء من الشكل الحالي</Button>
        </Popconfirm>
      </Flex>
      <Flex gap={6} wrap>
      </Flex>
    </Flex>
  )

  const stage = (
    <div
      ref={stageRef}
      data-testid="layout-stage"
      tabIndex={0}
      role="application"
      aria-label={`لوحة التصميم — ${canvas.width}×${canvas.height}`}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) setSelected(null)
      }}
      style={{
        position: 'relative',
        width: '100%',
        height: stageHeight,
        overflow: 'hidden',
        borderRadius: 12,
        // رقعة شطرنج بلون السمة — تُظهر ما يتجاوز البطاقة من الصورة.
        background: `repeating-conic-gradient(${token.colorFillTertiary} 0% 25%, ${token.colorFillQuaternary} 0% 50%) 0 0 / 20px 20px`,
        touchAction: 'none',
        outline: 'none',
      }}
    >
      {layout && (
        <>
          {/* ما يتجاوز البطاقة من الصورة — شبحٌ للتوجيه، التطبيق يقصّه. */}
          {imageSrc &&
            layout.elements
              .filter((e) => e.kind === 'image' && !e.hidden)
              .map((e) => (
                <img
                  key="ghost"
                  aria-hidden
                  alt=""
                  src={imageSrc}
                  draggable={false}
                  style={{
                    position: 'absolute',
                    left: originX + e.x * scale,
                    top: originY + e.y * scale,
                    width: e.w * scale,
                    height: e.h * scale,
                    objectFit: e.fit === 'fill' ? 'fill' : 'contain',
                    opacity: 0.22,
                    pointerEvents: 'none',
                  }}
                />
              ))}
          <div style={{ position: 'absolute', left: originX, top: originY, pointerEvents: 'none' }}>
            <BannerCanvas
              layout={layout}
              placement={placement}
              scale={scale}
              imageSrc={imageSrc}
              textFor={textFor}
              hiddenOpacity={0.25}
            />
          </div>
          {/* أهداف اللمس — الطبقة الأعلى أولاً في الالتقاط. */}
          {paintOrder(layout.elements)
            .filter((e) => !e.hidden)
            .map((e) => (
              <div
                key={e.kind}
                data-testid={`layout-hit-${e.kind}`}
                role="button"
                aria-label={`${KIND_LABELS[e.kind]} — اسحب لتحريكه`}
                aria-pressed={selected === e.kind}
                onPointerDown={(event) => beginDrag(event, e.kind, null)}
                style={{
                  position: 'absolute',
                  left: originX + e.x * scale,
                  top: originY + e.y * scale,
                  width: Math.max(e.w * scale, 6),
                  height: Math.max(e.h * scale, 6),
                  cursor: dragging === e.kind ? 'grabbing' : 'grab',
                  outline:
                    selected === e.kind
                      ? '2px solid #1677ff'
                      : '1px dashed rgba(255,255,255,0.55)',
                  outlineOffset: 0,
                  borderRadius: 2,
                }}
              />
            ))}
          {selectedElement && !selectedElement.hidden && (
            <div
              aria-hidden
              style={{
                position: 'absolute',
                left: originX + selectedElement.x * scale,
                top: originY + selectedElement.y * scale,
                width: selectedElement.w * scale,
                height: selectedElement.h * scale,
                pointerEvents: 'none',
              }}
            >
              {((selectedElement.kind === 'image' && selectedElement.fit !== 'fill') || compact ? CORNERS : [...CORNERS, ...EDGES]).map((h) => {
                const p = handlePosition(h, { width: selectedElement.w * scale, height: selectedElement.h * scale })
                return (
                  <div
                    key={h}
                    data-testid={`layout-handle-${h}`}
                    onPointerDown={(event) => beginDrag(event, selectedElement.kind, h)}
                    style={{
                      position: 'absolute',
                      left: p.x - hitSize / 2,
                      top: p.y - hitSize / 2,
                      width: hitSize,
                      height: hitSize,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: HANDLE_CURSOR[h],
                      pointerEvents: 'auto',
                      touchAction: 'none',
                    }}
                  >
                    <span
                      style={{
                        width: handleSize,
                        height: handleSize,
                        borderRadius: h.length === 2 ? 3 : handleSize,
                        background: '#fff',
                        border: '2px solid #1677ff',
                        boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
                      }}
                    />
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}
      {!layout && (
        <Flex align="center" justify="center" style={{ height: '100%' }}>
          <Spin />
        </Flex>
      )}
    </div>
  )

  const layers = layout && (
    <div>
      <Typography.Text strong>الطبقات</Typography.Text>
      <Typography.Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 6 }}>
        الأعلى في القائمة يُرسم فوق ما تحته.
      </Typography.Text>
      <Flex vertical gap={4} data-testid="layout-layers">
        {[...paintOrder(layout.elements)].reverse().map((e) => {
          const hasText = e.kind === 'image' || textOf(banner, e.kind) !== null
          return (
            <Flex
              key={e.kind}
              align="center"
              gap={6}
              style={{
                padding: '4px 6px',
                borderRadius: 8,
                border: `1px solid ${selected === e.kind ? token.colorPrimary : token.colorBorderSecondary}`,
                background: selected === e.kind ? `color-mix(in srgb, ${token.colorPrimary} 22%, transparent)` : undefined,
              }}
            >
              <Button
                type="text"
                size="small"
                aria-label={`تحديد ${KIND_LABELS[e.kind]}`}
                onClick={() => setSelected(e.kind)}
                style={{ flex: 1, justifyContent: 'flex-start', minWidth: 0, overflow: 'hidden' }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{KIND_LABELS[e.kind]}</span>
                {!hasText && <Tag style={{ marginInlineStart: 6 }}>بلا نصّ</Tag>}
              </Button>
              <Tooltip title={e.hidden ? 'إظهار' : 'إخفاء'}>
                <Button
                  size="small"
                  type="text"
                  aria-label={`${e.hidden ? 'إظهار' : 'إخفاء'} ${KIND_LABELS[e.kind]}`}
                  icon={e.hidden ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                  onClick={() => patchElement(e.kind, { hidden: !e.hidden })}
                />
              </Tooltip>
            </Flex>
          )
        })}
      </Flex>
      {missingKinds(layout).length > 0 && (
        <Flex gap={6} wrap style={{ marginTop: 8 }}>
          {missingKinds(layout).map((kind) => (
            <Button key={kind} size="small" icon={<PlusOutlined />} onClick={() => addElement(kind)}>
              {KIND_LABELS[kind]}
            </Button>
          ))}
        </Flex>
      )}
    </div>
  )

  const numberField = (label: string, field: 'x' | 'y' | 'w' | 'h', value: number) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {label}
      </Typography.Text>
      <InputNumber
        aria-label={label}
        value={Math.round(value * 10) / 10}
        step={1}
        precision={1}
        onChange={(v) => setRectField(field, typeof v === 'number' ? v : null)}
        style={{ width: '100%' }}
      />
    </label>
  )

  const properties = layout && (
    <div data-testid="layout-properties">
      {!selectedElement ? (
        <Typography.Text type="secondary">
          اختر عنصراً من اللوحة أو من الطبقات لتعديله. اسحبه لتحريكه، واسحب مقابضه لتغيير حجمه، وحرّكه
          بالأسهم (مع Shift لخطوة ١٠).
        </Typography.Text>
      ) : (
        <Flex vertical gap={10}>
          <Typography.Text strong>{KIND_LABELS[selectedElement.kind]}</Typography.Text>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 8 }}>
            {numberField('من اليسار', 'x', selectedElement.x)}
            {numberField('من الأعلى', 'y', selectedElement.y)}
            {numberField('العرض', 'w', selectedElement.w)}
            {numberField('الارتفاع', 'h', selectedElement.h)}
          </div>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            الوحدات بكسلات البطاقة المرجعية ({canvas.width}×{canvas.height}) — تُكبَّر بالنسبة نفسها على كل شاشة.
          </Typography.Text>

          {selectedElement.kind === 'image' ? (
            <Flex vertical gap={8}>
              <Flex align="center" gap={8} wrap>
                <Switch
                  aria-label="الحفاظ على نسبة الصورة"
                  checked={selectedElement.fit !== 'fill'}
                  onChange={(checked) => {
                    if (!layout) return
                    if (!checked) {
                      patchElement('image', { fit: 'fill' })
                      return
                    }
                    const current = elementRect(selectedElement)
                    const a = selectedElement.aspect ?? 1
                    const next = withElement(layout, 'image', { fit: 'contain' })
                    placeElement(next, 'image', { ...current, height: current.width / a }, 'commit')
                  }}
                />
                <Typography.Text>الحفاظ على نسبة الصورة</Typography.Text>
              </Flex>
              {selectedElement.fit === 'fill' && (
                <Alert type="warning" showIcon title="الصورة تملأ صندوقها وقد تتمدّد. فعّل «الحفاظ على النسبة» لإعادتها." />
              )}
            </Flex>
          ) : (
            <Flex vertical gap={8}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                حجم الخطّ
              </Typography.Text>
              <Flex gap={8} align="center">
                <Slider
                  ariaLabelForHandle="حجم الخطّ"
                  style={{ flex: 1, minWidth: 0 }}
                  min={FONT_SIZE_MIN}
                  max={FONT_SIZE_MAX}
                  step={0.5}
                  value={selectedElement.fontSize ?? DEFAULT_FONT_SIZE[placement][selectedElement.kind as 'title']}
                  onChange={(v) => replace(withElement(layout, selectedElement.kind, { fontSize: v }))}
                  onChangeComplete={(v) => patchElement(selectedElement.kind, { fontSize: v })}
                />
                <InputNumber
                  aria-label="حجم الخطّ بالأرقام"
                  min={FONT_SIZE_MIN}
                  max={FONT_SIZE_MAX}
                  step={0.5}
                  value={selectedElement.fontSize ?? DEFAULT_FONT_SIZE[placement][selectedElement.kind as 'title']}
                  onChange={(v) => typeof v === 'number' && patchElement(selectedElement.kind, { fontSize: v })}
                  style={{ width: 84 }}
                />
              </Flex>
              <Segmented
                aria-label="محاذاة النصّ"
                block
                value={selectedElement.align ?? 'right'}
                onChange={(v) => patchElement(selectedElement.kind, { align: v as 'left' | 'center' | 'right' })}
                options={[
                  { label: 'يمين', value: 'right' },
                  { label: 'وسط', value: 'center' },
                  { label: 'يسار', value: 'left' },
                ]}
              />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                النصّ يلتفّ داخل صندوقه ويُصغَّر إن طال، فلا يخرج منه أبداً.
                {textOf(banner, selectedElement.kind) === null && ' لا نصّ لهذا العنصر في البنر — لن يظهر حتى تكتبه من «تعديل».'}
              </Typography.Text>
            </Flex>
          )}

          <Flex gap={6} wrap>
            <Tooltip title="في المقدّمة">
              <Button aria-label="في المقدّمة" icon={<VerticalAlignTopOutlined />} onClick={() => reorder(selectedElement.kind, 'top')} />
            </Tooltip>
            <Tooltip title="طبقةً للأمام">
              <Button aria-label="طبقةً للأمام" icon={<ArrowUpOutlined />} onClick={() => reorder(selectedElement.kind, 'up')} />
            </Tooltip>
            <Tooltip title="طبقةً للخلف">
              <Button aria-label="طبقةً للخلف" icon={<ArrowDownOutlined />} onClick={() => reorder(selectedElement.kind, 'down')} />
            </Tooltip>
            <Tooltip title="في الخلفية">
              <Button aria-label="في الخلفية" icon={<VerticalAlignBottomOutlined />} onClick={() => reorder(selectedElement.kind, 'bottom')} />
            </Tooltip>
            <Button
              icon={selectedElement.hidden ? <EyeOutlined /> : <EyeInvisibleOutlined />}
              onClick={() => patchElement(selectedElement.kind, { hidden: !selectedElement.hidden })}
            >
              {selectedElement.hidden ? 'إظهار' : 'إخفاء'}
            </Button>
          </Flex>
        </Flex>
      )}
    </div>
  )

  const footer = (
    <Flex gap={8} wrap>
      <Button
        type="primary"
        loading={saving}
        // لا حفظ قبل أن تُعرف نسبة الصورة ولا لتصميمٍ يخالف الشكل أو حدود اللوحة.
        disabled={!outgoing || !dirty || violation !== null}
        onClick={() => outgoing && onSave(outgoing)}
      >
        حفظ التصميم
      </Button>
      {saved && (
        <Popconfirm
          title="إزالة التصميم الحرّ؟"
          description="يعود البنر للشكل القائم في التطبيق."
          okText="إزالة"
          cancelText="إلغاء"
          onConfirm={() => onSave(null)}
        >
          <Button danger disabled={saving}>
            إزالة التصميم الحرّ
          </Button>
        </Popconfirm>
      )}
      <Button type="text" disabled={saving} onClick={onCancel}>
        إلغاء
      </Button>
    </Flex>
  )

  return (
    <div ref={rootRef} onKeyDown={onKeyDown} style={{ width: '100%', minWidth: 0 }} data-testid="banner-layout-editor">
      <Flex vertical gap={12}>
        {header}
        {imageFailed && <Alert type="warning" showIcon title="تعذّر تحميل صورة البنر — نسبتها مفترضةٌ مربّعة." />}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: wide ? `minmax(0, 1fr) ${PANEL_WIDTH}px` : 'minmax(0, 1fr)',
            gap: 16,
            alignItems: 'start',
          }}
        >
          <div
            style={
              wide
                ? { minWidth: 0 }
                : // الهاتف: اللوحة تبقى ظاهرةً أعلى الشاشة وأدوات التعديل تمرّ تحتها.
                  { minWidth: 0, position: 'sticky', top: 0, zIndex: 3, background: token.colorBgElevated, paddingBottom: 6 }
            }
          >
            {stage}
            <div aria-live="polite" style={{ minHeight: 22, marginTop: 6 }}>
              {notice ? (
                <Typography.Text type="danger" data-testid="layout-notice">
                  {notice}
                </Typography.Text>
              ) : violation ? (
                <Typography.Text type="danger">{violation.message}</Typography.Text>
              ) : (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  النصّ والصورة يتداخلان بحرّية — الطبقات تحدّد ما يظهر في المقدّمة.
                </Typography.Text>
              )}
            </div>
          </div>
          <Flex vertical gap={16} style={{ minWidth: 0 }}>
            {properties}
            {layers}
          </Flex>
        </div>
        <Alert
          type="info"
          showIcon
          title="نسخ التطبيق الأقدم تعرض البنر بالشكل القائم؛ الأحدث تعرض هذا التصميم. زرّ «تسوّق الآن» يظهر بلغة الزبون."
        />
        {footer}
      </Flex>
    </div>
  )
}
