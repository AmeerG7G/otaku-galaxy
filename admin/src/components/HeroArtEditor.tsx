import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import {
  Alert,
  Button,
  Descriptions,
  Flex,
  InputNumber,
  Slider,
  Space,
  Tag,
  Typography,
} from 'antd'
import { UndoOutlined } from '@ant-design/icons'
import type { AdminBanner, BannerArtPlacement } from '../types/banners'
import { resolveMediaUrl } from '../utils/media'
import {
  ART_SCALE_MAX,
  ART_SCALE_MIN,
  CARD_RADIUS,
  PREVIEW_CARD_HEIGHT,
  TEXT_START,
  artBoxFor,
  cardWidthFor,
  clamp01,
  clampScale,
  legacyRect,
  placedRect,
  placementAt,
  placementFromLegacy,
  roundPlacement,
  textColumnFor,
} from './heroArtGeometry'

/**
 * عرض البطاقة المرجعي — هاتف ٤١٢. المعاينة تأخذه حين تتّسع له المساحة، وإلا
 * عرض المساحة نفسها (STEP 93: لا اختيار جهاز، ولا تمرير أفقي على الهاتف).
 */
const REFERENCE_CARD_WIDTH = cardWidthFor(412)

/** عرض الحاوية الفعلي — `0` قبل القياس (وفي jsdom). */
function useContainerWidth() {
  const ref = useRef<HTMLDivElement>(null)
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

/** خطوة الأسهم: ١٪، ومع Shift ‏١٠٪. */
const KEY_STEP = 0.01
const KEY_STEP_LARGE = 0.1

interface HeroArtEditorProps {
  banner: AdminBanner
  saving: boolean
  /** `null` = العودة للرسم الافتراضي. */
  onSave: (placement: BannerArtPlacement | null) => void
  onCancel: () => void
}

function percent(value: number): string {
  return `${Math.round(value * 100)}٪`
}

function samePlacement(a: BannerArtPlacement | null, b: BannerArtPlacement | null): boolean {
  if (a === null || b === null) return a === b
  return a.x === b.x && a.y === b.y && a.scale === b.scale
}

/**
 * محرّر موضع صورة بنر البطل وحجمها — معاينةٌ لبطاقة البطل كما يرسمها
 * التطبيق، تُسحب فيها الصورة وتُكبَّر، ثم تُحفظ نِسَباً (هجرة ١٠١).
 *
 * الصورة تبقى داخل صندوق الرسم أفقياً (لا تدخل تحت عمود النصّ)، ومركزها
 * داخله عمودياً؛ ما يتجاوز حافّة البطاقة يُقصّ كما في التطبيق. لا تشويه:
 * العرض يتبع نسبة الصورة دائماً.
 */
export default function HeroArtEditor({ banner, saving, onSave, onCancel }: HeroArtEditorProps) {
  const initial = banner.artPlacement ?? null
  const [placement, setPlacement] = useState<BannerArtPlacement | null>(initial)
  const [wrapRef, wrapWidth] = useContainerWidth()
  const [aspect, setAspect] = useState(1)
  const drag = useRef<{ pointerX: number; pointerY: number; left: number; top: number } | null>(
    null,
  )

  const cardWidth = wrapWidth > 0 ? Math.min(wrapWidth, REFERENCE_CARD_WIDTH) : REFERENCE_CARD_WIDTH
  const cardHeight = PREVIEW_CARD_HEIGHT
  const box = useMemo(() => artBoxFor(cardWidth, cardHeight), [cardWidth, cardHeight])
  const rect = placement ? placedRect(box, aspect, placement) : legacyRect(box, aspect)
  const column = textColumnFor(cardWidth)
  const imageSrc = resolveMediaUrl(banner.imageUrl)
  const dirty = !samePlacement(placement, initial)

  /** الموضع الحالي، أو نقطة انطلاقٍ تطابق الرسم الافتراضي. */
  const current = (): BannerArtPlacement => placement ?? placementFromLegacy(box, aspect)

  const setScale = (value: number | null) => {
    if (value === null || !Number.isFinite(value)) return
    setPlacement(roundPlacement({ ...current(), scale: clampScale(value) }))
  }

  const onPointerDown = (event: PointerEvent<HTMLImageElement>) => {
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    drag.current = { pointerX: event.clientX, pointerY: event.clientY, left: rect.left, top: rect.top }
    if (!placement) setPlacement(roundPlacement(current()))
  }

  const onPointerMove = (event: PointerEvent<HTMLImageElement>) => {
    const start = drag.current
    if (!start) return
    const dx = event.clientX - start.pointerX
    const dy = event.clientY - start.pointerY
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
    const scale = (placement ?? current()).scale
    setPlacement(
      roundPlacement(
        placementAt(
          box,
          aspect,
          scale,
          start.left + dx,
          start.top + dy,
        ),
      ),
    )
  }

  const endDrag = (event: PointerEvent<HTMLImageElement>) => {
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    drag.current = null
  }

  /** الأسهم تحرّك الصورة بصرياً: يسارٌ نحو النهاية (x أكبر يعني نحو النصّ). */
  const onKeyDown = (event: KeyboardEvent<HTMLImageElement>) => {
    const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP
    const base = current()
    const moves: Record<string, Partial<BannerArtPlacement>> = {
      ArrowLeft: { x: clamp01(base.x - step) },
      ArrowRight: { x: clamp01(base.x + step) },
      ArrowUp: { y: clamp01(base.y - step) },
      ArrowDown: { y: clamp01(base.y + step) },
    }
    const move = moves[event.key]
    if (!move) return
    event.preventDefault()
    setPlacement(roundPlacement({ ...base, ...move }))
  }

  const shown = placement ?? current()

  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
        اسحب الصورة داخل الإطار المنقّط، أو استعمل الأسهم (مع Shift لخطوة أكبر).
        الصورة لا تدخل تحت النصّ، ونسبتها لا تتغيّر؛ ما يتجاوز حافّة البطاقة
        يُقصّ كما في التطبيق. الموضع يُحفظ نِسَباً فيصدق على كل الشاشات.
      </Typography.Paragraph>

      <div ref={wrapRef} style={{ width: '100%', minWidth: 0, paddingBlock: 4, display: 'flex', justifyContent: 'center' }}>
        <div
          data-testid="hero-art-card"
          dir="rtl"
          style={{
            position: 'relative',
            width: cardWidth,
            height: cardHeight,
            borderRadius: CARD_RADIUS,
            overflow: 'hidden',
            background:
              'linear-gradient(to bottom left, #F0459B 0%, #8B5CF6 58%, #4FA3F0 100%)',
            boxShadow: '0 20px 40px rgba(139, 92, 246, 0.30)',
            userSelect: 'none',
            touchAction: 'none',
          }}
        >
          {/* الدائرة الزخرفية — `PositionedDirectional(top: -40, start: -30)`. */}
          <div
            aria-hidden
            style={{
              position: 'absolute',
              top: -40,
              right: -30,
              width: 170,
              height: 170,
              borderRadius: '50%',
              background: 'rgba(255,255,255,0.12)',
            }}
          />
          {/* حدود الحركة المدعومة — صندوق الرسم. */}
          <div
            data-testid="hero-art-box"
            aria-hidden
            style={{
              position: 'absolute',
              left: box.left,
              top: box.top,
              width: box.width,
              height: box.height,
              border: '1px dashed rgba(255,255,255,0.7)',
              borderRadius: 6,
              pointerEvents: 'none',
            }}
          />
          {imageSrc && (
            <img
              data-testid="hero-art-image"
              src={imageSrc}
              alt="صورة البنر"
              draggable={false}
              tabIndex={0}
              role="slider"
              aria-label="موضع صورة البنر"
              aria-valuetext={`أفقي ${percent(shown.x)}، عمودي ${percent(shown.y)}، حجم ×${shown.scale.toFixed(2)}`}
              onLoad={(event) => {
                const img = event.currentTarget
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setAspect(img.naturalWidth / img.naturalHeight)
                }
              }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onKeyDown={onKeyDown}
              style={{
                position: 'absolute',
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
                objectFit: 'contain',
                cursor: 'grab',
                outline: 'none',
              }}
            />
          )}
          {/* عمود النصّ للسياق فقط — مكانه وعرضه كما في التطبيق. */}
          <div
            aria-hidden
            style={{
              position: 'absolute',
              top: 22,
              right: TEXT_START,
              width: column,
              color: '#fff',
              pointerEvents: 'none',
            }}
          >
            {banner.subtitleAr && (
              <div
                style={{
                  display: 'inline-block',
                  fontSize: 10.5,
                  fontWeight: 800,
                  padding: '4px 11px',
                  borderRadius: 999,
                  background: 'rgba(255,255,255,0.2)',
                  marginBottom: 10,
                }}
              >
                {banner.subtitleAr}
              </div>
            )}
            {banner.titleAr && (
              <div style={{ fontSize: 23, fontWeight: 900, lineHeight: 1.3 }}>{banner.titleAr}</div>
            )}
            <div
              style={{
                display: 'inline-block',
                marginTop: 14,
                fontSize: 12.5,
                fontWeight: 800,
                padding: '8px 19px',
                borderRadius: 999,
                background: '#fff',
                color: '#25123F',
              }}
            >
              تسوّق الآن
            </div>
          </div>
        </div>
      </div>

      <Flex gap={12} align="center" wrap>
        <Typography.Text strong>الحجم</Typography.Text>
        <Slider
          ariaLabelForHandle="حجم الصورة"
          style={{ flex: 1, minWidth: 180 }}
          min={ART_SCALE_MIN}
          max={ART_SCALE_MAX}
          step={0.01}
          value={shown.scale}
          onChange={(value) => setScale(value)}
          tooltip={{ formatter: (value) => `×${value?.toFixed(2)}` }}
        />
        <InputNumber
          aria-label="الحجم بالأرقام"
          min={ART_SCALE_MIN}
          max={ART_SCALE_MAX}
          step={0.05}
          precision={2}
          value={shown.scale}
          onChange={(value) => setScale(value)}
          prefix="×"
          style={{ width: 110 }}
        />
      </Flex>

      <Descriptions size="small" column={{ xs: 1, sm: 3 }} bordered>
        <Descriptions.Item label="أفقياً">
          <span data-testid="hero-art-x">{percent(shown.x)}</span>
        </Descriptions.Item>
        <Descriptions.Item label="عمودياً">
          <span data-testid="hero-art-y">{percent(shown.y)}</span>
        </Descriptions.Item>
        <Descriptions.Item label="الحجم">
          <span data-testid="hero-art-scale">×{shown.scale.toFixed(2)}</span>
        </Descriptions.Item>
      </Descriptions>

      {placement === null ? (
        <Tag color="default">الموضع الافتراضي — كما يظهر الآن في التطبيق</Tag>
      ) : (
        <Typography.Text type="secondary">
          أفقياً: ٠٪ عند طرف البطاقة، ١٠٠٪ عند حدّ النصّ. عمودياً: موضع مركز الصورة
          من أعلى الإطار إلى أسفله.
        </Typography.Text>
      )}

      <Alert
        type="info"
        showIcon
        title="المعاينة بالعربية بخطٍّ عادي. ارتفاع البطاقة في التطبيق يتبع طول النصّ ولغة الزبون، فقد تختلف المسافات قليلاً؛ النِّسَب نفسها تُطبَّق."
      />

      <Flex gap={8} wrap>
        <Button
          type="primary"
          loading={saving}
          disabled={!dirty}
          onClick={() => onSave(placement ? roundPlacement(placement) : null)}
        >
          حفظ
        </Button>
        <Button
          icon={<UndoOutlined />}
          disabled={placement === null || saving}
          onClick={() => setPlacement(null)}
        >
          إعادة الافتراضي
        </Button>
        <Button type="text" disabled={saving} onClick={onCancel}>
          إلغاء
        </Button>
      </Flex>
    </Space>
  )
}
