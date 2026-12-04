import type { BannerLayoutElement, BannerPlacement } from '../../types/banners'

/**
 * أنماط رسم التصميم الحرّ — نسخةٌ من `_TextKind` وألوان البطاقات في التطبيق
 * (`banner_composition.dart` و`home_compositions.dart`). غيّرهما معاً.
 */

export const HERO_GRADIENT = 'linear-gradient(to bottom left, #F0459B 0%, #8B5CF6 58%, #4FA3F0 100%)'
/** تدرّج البطاقة الترويجية الأولى في التطبيق (`_palettes[0]`: سماوي ← بنفسجي). */
export const PROMO_GRADIENT = 'linear-gradient(to bottom left, #4FA3F0 0%, #8B5CF6 100%)'

interface TextStyleSpec {
  family: string
  weight: number
  lineHeight: number
  color: string
  letterSpacing: number
  pill: boolean
  background?: string
}

export function textStyleFor(kind: BannerLayoutElement['kind'], placement: BannerPlacement): TextStyleSpec {
  switch (kind) {
    case 'title':
      return { family: '"Tajawal", "Cairo", sans-serif', weight: 900, lineHeight: 1.3, color: '#fff', letterSpacing: -0.3, pill: false }
    case 'subtitle':
      return placement === 'hero'
        ? { family: '"Cairo", "Tajawal", sans-serif', weight: 800, lineHeight: 1.25, color: '#fff', letterSpacing: 0, pill: true, background: 'rgba(0,0,0,0.26)' }
        : { family: '"Cairo", "Tajawal", sans-serif', weight: 500, lineHeight: 1.25, color: 'rgba(255,255,255,0.88)', letterSpacing: 0, pill: false }
    default:
      return { family: '"Cairo", "Tajawal", sans-serif', weight: 800, lineHeight: 1.25, color: '#25123F', letterSpacing: 0, pill: true, background: '#fff' }
  }
}

