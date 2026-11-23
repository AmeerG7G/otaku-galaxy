# «ذكرني» — server-side Kurdish text awaiting native review (2026-11-20)

The app strings for «ذكرني» are in `review-queue.json` (`remindMe`, `reminderActiveCancel`,
`loginRequiredForReminder`, `reminderSet`, `reminderAlreadySet`, `reminderCancelled`,
`accountPendingAlreadyRegisteredHint`). The texts below live in the **backend** and are not
covered by that queue. All Kurdish here is a **proposal**: no Sorani speaker has reviewed it.

| Where | Arabic (approved / source) | Kurdish (proposed — NEEDS_NATIVE_REVIEW) |
|---|---|---|
| `notificationTemplates.ts` `reminderAvailable` body | المنتج الذي طلبت تذكيراً به أصبح متاحاً الآن! يمكنك زيارة المتجر للاطلاع عليه. **(owner-approved wording)** | ئەو بەرهەمەی داوای بیرخستنەوەت بۆی کردبوو ئێستا بەردەستە! دەتوانیت سەردانی فرۆشگاکە بکەیت بۆ بینینی. |
| `notificationTemplates.ts` `reminderAvailable` title | `«{product}» أصبح متاحاً الآن` (words taken from the approved body) | `«{product}» ئێستا بەردەستە` |
| `errorMessages.ts` `REMINDER_NOT_AVAILABLE` | التذكير متاح للمنتج الذي لم يُعلن سعره وله موعد توفرٍ قادم | بیرخستنەوە تەنها بۆ ئەو بەرهەمەیە کە نرخەکەی ڕانەگەیەندراوە و کاتی بەردەستبوونی داهاتووی هەیە |
| `errorMessages.ts` `SESSION_RENEWAL_CUSTOMERS_ONLY` | تجديد الجلسة متاح لحسابات الزبائن فقط | نوێکردنەوەی دانیشتن تەنها بۆ هەژماری کڕیارانە |

Terms reused from existing strings: «بیرخستنەوە» (backend reminder messages), «بەردەست» (availability),
«فرۆشگاکە» (the store), «گەلاکسی ئۆتاکو» (app name).

Points a reviewer should check: the past-tense «کردبوو» vs «کرد» in the notification body, and
whether «بیرم بخەرەوە» reads naturally as a button label (Arabic «ذكرني» is a short imperative).
