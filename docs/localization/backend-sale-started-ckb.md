# «بدأ بيعه» — server-side notification text awaiting review (2026-11-24)

The notification written when a coming-soon product's sale opens (`PARAM_TEMPLATES.saleStarted` in
`backend/src/domain/notificationTemplates.ts`). It lives in the **backend**, so it is not covered by
`review-queue.json`. **Both languages are proposals**: the Arabic needs owner approval and no Sorani
speaker has read the Kurdish. Nothing here is native-approved.

| Part | Arabic (proposed — owner approval needed) | Kurdish (proposed — NEEDS_NATIVE_REVIEW) |
|---|---|---|
| title | `«{product}» بدأ بيعه الآن` | `«{product}» ئێستا دەستی بە فرۆشتن کرد` |
| body | المنتج الذي كنت تنتظره صار متاحاً للشراء. سارع قبل نفاد الكمية. | ئەو بەرهەمەی چاوەڕێت دەکرد ئێستا بۆ کڕین بەردەستە. پەلە بکە پێش تەواوبوونی. |

Terms reused from existing text: «پەلە بکە پێش تەواوبوونی» (`backInStock` body), «بەردەست» (availability).
Points a reviewer should check: «دەستی بە فرۆشتن کرد» vs a more idiomatic «دەستپێکرد»; «کڕین» for «purchase».
