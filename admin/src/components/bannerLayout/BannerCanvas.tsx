import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { BannerLayout, BannerLayoutElement, BannerPlacement } from '../../types/banners'
import { BANNER_CANVAS, DEFAULT_FONT_SIZE, paintOrder, pillPadding } from './geometry'
import { HERO_GRADIENT, PROMO_GRADIENT, textStyleFor } from './textStyle'

/**
 * رسم التصميم الحرّ كما يرسمه التطبيق (`BannerComposition` في
 * `lib/features/home/presentation/widgets/banner_composition.dart`).
 *
 * [CRITICAL] كل قاعدة رسمٍ هنا نسخةٌ من هناك: الخطّ (Tajawal للعنوان، Cairo
 * لغيره) ووزنه وارتفاع سطره، حشوة الكبسولة، المحاذاة، والتصغير المتناسب حين
 * يطول النصّ عن صندوقه (`BoxFit.scaleDown`). النصّ لا يخرج من صندوقه أبداً،
 * فما يُفحص على الصناديق (حدود اللوحة) يصحّ هنا وهناك. الترتيب بالطبقة `z`.
 */

/**
 * نصٌّ يلتفّ على عرض صندوقه ويُصغَّر متناسباً إن طال عن ارتفاعه — مثل
 * `FittedBox(scaleDown)` حول `SizedBox(width)` في التطبيق.
 */
function FitText({
  text,
  width,
  height,
  align,
  style,
}: {
  text: string
  width: number
  height: number
  align: 'left' | 'center' | 'right'
  style: CSSProperties
}) {
  const inner = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(1)

  useLayoutEffect(() => {
    const node = inner.current
    if (!node) return
    const measure = () => {
      const natural = node.scrollHeight
      setFit(natural > height && natural > 0 ? height / natural : 1)
    }
    measure()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(node)
    document.fonts?.ready.then(measure).catch(() => undefined)
    return () => observer?.disconnect()
  }, [text, width, height, style.fontSize, style.fontFamily])

  const originX = align === 'left' ? 'left' : align === 'right' ? 'right' : 'center'
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center',
      }}
    >
      <div
        ref={inner}
        dir="rtl"
        style={{
          ...style,
          width: Math.max(0, width),
          flex: 'none',
          textAlign: align,
          whiteSpace: 'pre-wrap',
          overflowWrap: 'break-word',
          transform: fit < 1 ? `scale(${fit})` : undefined,
          transformOrigin: `${originX} center`,
        }}
      >
        {text}
      </div>
    </div>
  )
}

export interface BannerCanvasProps {
  layout: BannerLayout
  placement: BannerPlacement
  /** بكسل شاشةٍ لكل وحدة لوحة. */
  scale: number
  imageSrc?: string
  /** نصّ كل عنصر — `null` = لا يُرسم (كما في التطبيق). */
  textFor: (kind: BannerLayoutElement['kind']) => string | null
  /** شفافية العناصر المخفية في المحرّر (التطبيق لا يرسمها). `undefined` = لا تُرسم. */
  hiddenOpacity?: number
}

/** البطاقة كاملةً بمقياس [scale] — مقصوصةً على حوافّها كما في التطبيق. */
export default function BannerCanvas({ layout, placement, scale, imageSrc, textFor, hiddenOpacity }: BannerCanvasProps) {
  const { width: W, height: H } = BANNER_CANVAS[placement]
  const s = scale
  return (
    <div
      data-testid="banner-canvas"
      style={{
        position: 'relative',
        width: W * s,
        height: H * s,
        borderRadius: (placement === 'hero' ? 38 : 30) * s,
        overflow: 'hidden',
        background: placement === 'hero' ? HERO_GRADIENT : PROMO_GRADIENT,
        boxShadow: '0 12px 32px rgba(139, 92, 246, 0.28)',
        userSelect: 'none',
      }}
    >
      {placement === 'hero' && (
        <div
          aria-hidden
          style={{
            position: 'absolute',
            top: -40 * s,
            right: -30 * s,
            width: 170 * s,
            height: 170 * s,
            borderRadius: '50%',
            background: 'rgba(255,255,255,0.12)',
          }}
        />
      )}
      {paintOrder(layout.elements).map((el) => {
        if (el.hidden && hiddenOpacity === undefined) return null
        const box: CSSProperties = {
          position: 'absolute',
          left: el.x * s,
          top: el.y * s,
          width: el.w * s,
          height: el.h * s,
          opacity: el.hidden ? hiddenOpacity : undefined,
          pointerEvents: 'none',
        }
        if (el.kind === 'image') {
          if (!imageSrc) return null
          return (
            <img
              key={el.kind}
              data-testid="banner-canvas-image"
              src={imageSrc}
              alt=""
              draggable={false}
              style={{ ...box, objectFit: el.fit === 'fill' ? 'fill' : 'contain', objectPosition: 'center' }}
            />
          )
        }
        const text = textFor(el.kind)
        if (!text) return null
        const spec = textStyleFor(el.kind, placement)
        const pad = spec.pill ? pillPadding(el.w, el.h) : 0
        return (
          <div
            key={el.kind}
            data-testid={`banner-canvas-${el.kind}`}
            style={{
              ...box,
              background: spec.background,
              borderRadius: spec.pill ? (el.h * s) / 2 : undefined,
            }}
          >
            <div style={{ position: 'absolute', top: 0, bottom: 0, left: pad * s, right: pad * s }}>
              <FitText
                text={text}
                width={(el.w - 2 * pad) * s}
                height={el.h * s}
                align={el.align ?? 'right'}
                style={{
                  fontFamily: spec.family,
                  fontWeight: spec.weight,
                  fontSize: (el.fontSize ?? DEFAULT_FONT_SIZE[placement][el.kind]) * s,
                  lineHeight: spec.lineHeight,
                  letterSpacing: spec.letterSpacing * s,
                  color: spec.color,
                }}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}
