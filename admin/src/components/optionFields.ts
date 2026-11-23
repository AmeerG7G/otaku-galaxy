import type { ProductOptionInput } from '../types/products'

/** قيمة خيارٍ — صفٌّ في النموذج. عربيةٌ وحدها (المحتوى الكردي متقاعد، 2026-11-23). */
export interface OptionValueFields {
  ar: string
}

export interface OptionFields {
  name: string
  values: OptionValueFields[]
}

/** من الخادم إلى النموذج. */
export function optionsToFields(options: readonly ProductOptionInput[]): OptionFields[] {
  return options.map((option) => ({
    name: option.name,
    values: option.values.map((ar) => ({ ar })),
  }))
}

/** من النموذج إلى الخادم — مقصوصةً كما يقصّها الخادم. */
export function optionsFromFields(fields: readonly OptionFields[]): ProductOptionInput[] {
  return fields.map((option) => ({
    name: (option.name ?? '').trim(),
    values: option.values.map((value) => (value.ar ?? '').trim()),
  }))
}
