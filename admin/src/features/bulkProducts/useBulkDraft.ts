import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { uploadImage } from '../../api/uploadsApi'
import {
  allImages,
  draftReducer,
  emptyDraft,
  MAX_BULK_PRODUCTS,
  MAX_IMAGES_PER_PRODUCT,
  newImage,
  type BulkDraft,
  type DraftAction,
  type DraftImage,
} from './bulkDraft'
import { UploadQueue, type QueueStatus, type UploadFn } from './uploadQueue'

/**
 * المسودّة + طابور الرفع + معاينات `blob:` — كل ما يحتاجه معالج الإنشاء بالجملة.
 *
 * المعاينة رابط `blob:` للملف المحليّ (لا base64)؛ يبقى ما دامت الصورة في
 * المسودّة — إعادة تحميل ٨٠ صورة أصلية من الخادم للمعاينة كانت ستضاعف
 * الشبكة — ويُلغى عند الحذف أو الاستبدال أو مغادرة الصفحة.
 */

const makePreview = (file: File): string | undefined =>
  typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : undefined

const revoke = (image: DraftImage | undefined) => {
  if (image?.previewUrl && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(image.previewUrl)
}

export interface AddResult {
  accepted: number
  dropped: number
}

export function useBulkDraft(options: { upload?: UploadFn; initial?: BulkDraft } = {}) {
  const [draft, dispatch] = useReducer(draftReducer, options.initial ?? emptyDraft())
  const draftRef = useRef(draft)
  draftRef.current = draft
  const [queueStatus, setQueueStatus] = useState<QueueStatus>({ pausedUntil: null, active: 0, pending: 0 })

  const uploadRef = useRef<UploadFn>(
    options.upload ?? ((file, { signal, onProgress }) => uploadImage(file, 'product', { signal, onProgress })),
  )

  const queue = useMemo(
    () =>
      new UploadQueue({
        upload: (file, opts) => uploadRef.current(file, opts),
        onUpdate: (imageKey, update) => dispatch({ type: 'patchImage', imageKey, patch: update }),
        onStatus: setQueueStatus,
      }),
    [],
  )

  useEffect(() => {
    queue.reopen()
    return () => {
      queue.dispose()
      for (const image of allImages(draftRef.current)) revoke(image)
    }
  }, [queue])

  const findImage = (imageKey: string) => allImages(draftRef.current).find((image) => image.key === imageKey)

  /** صورٌ رئيسية ← منتجٌ لكل صورة بترتيب الاختيار، حتى ٨٠ في الدفعة. */
  const addPrimaryFiles = useCallback(
    (files: readonly File[]): AddResult => {
      const room = Math.max(0, MAX_BULK_PRODUCTS - draftRef.current.items.length)
      const accepted = files.slice(0, room)
      const images = accepted.map((file) => newImage(file, makePreview(file)))
      if (images.length > 0) {
        dispatch({ type: 'addItems', images })
        queue.enqueue(images.map((image) => ({ key: image.key, file: image.file! })))
      }
      return { accepted: accepted.length, dropped: files.length - accepted.length }
    },
    [queue],
  )

  const addGalleryFiles = useCallback(
    (itemKey: string, files: readonly File[]): AddResult => {
      const item = draftRef.current.items.find((candidate) => candidate.key === itemKey)
      if (!item) return { accepted: 0, dropped: files.length }
      const room = Math.max(0, MAX_IMAGES_PER_PRODUCT - 1 - item.gallery.length)
      const accepted = files.slice(0, room)
      const images = accepted.map((file) => newImage(file, makePreview(file)))
      if (images.length > 0) {
        dispatch({ type: 'addGallery', itemKey, images })
        queue.enqueue(images.map((image) => ({ key: image.key, file: image.file! })))
      }
      return { accepted: accepted.length, dropped: files.length - accepted.length }
    },
    [queue],
  )

  const retryImage = useCallback(
    (imageKey: string) => {
      const image = findImage(imageKey)
      if (image?.file && image.state === 'failed') queue.retry(imageKey, image.file)
    },
    [queue],
  )

  /** استبدال صورةٍ (رئيسية أو إضافية) بملفٍ جديد — الصورة القديمة تُلغى. */
  const replaceImage = useCallback(
    (imageKey: string, file: File) => {
      const old = findImage(imageKey)
      if (!old) return
      queue.cancel(imageKey)
      revoke(old)
      const image = newImage(file, makePreview(file))
      dispatch({ type: 'replaceImage', imageKey, image })
      queue.enqueue([{ key: image.key, file }])
    },
    [queue],
  )

  const removeItem = useCallback(
    (itemKey: string) => {
      const item = draftRef.current.items.find((candidate) => candidate.key === itemKey)
      if (!item) return
      for (const image of [item.primary, ...item.gallery]) {
        queue.cancel(image.key)
        revoke(image)
      }
      dispatch({ type: 'removeItem', itemKey })
    },
    [queue],
  )

  const removeGalleryImage = useCallback(
    (itemKey: string, imageKey: string) => {
      queue.cancel(imageKey)
      revoke(findImage(imageKey))
      dispatch({ type: 'removeGallery', itemKey, imageKey })
    },
    [queue],
  )

  /** بعد النجاح أو «ابدأ من جديد»: الطابور يتوقّف والمعاينات تُلغى. */
  const reset = useCallback(
    (next: BulkDraft = emptyDraft()) => {
      for (const image of allImages(draftRef.current)) {
        queue.cancel(image.key)
        revoke(image)
      }
      dispatch({ type: 'restore', draft: next })
    },
    [queue],
  )

  const edit = useCallback((action: DraftAction) => dispatch(action), [])

  return {
    draft,
    edit,
    queueStatus,
    addPrimaryFiles,
    addGalleryFiles,
    retryImage,
    replaceImage,
    removeItem,
    removeGalleryImage,
    reset,
  }
}

export type BulkDraftController = ReturnType<typeof useBulkDraft>
