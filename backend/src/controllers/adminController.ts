import type { RequestHandler } from 'express';
import { adminService } from '../services/adminService.js';
import { adminCustomerDeletionService } from '../services/adminCustomerDeletionService.js';
import { orderService } from '../services/orderService.js';
import { created, ok } from '../utils/response.js';
import { parse } from '../utils/zod.js';
import { paginationSchema } from '../validators/catalog.js';
import {
  adminOrderIdParamSchema,
  listOrdersSchema,
  rescheduleReminderSchema,
  updateOrderStatusSchema,
} from '../validators/orders.js';
import { AppError, Errors } from '../utils/errors.js';
import {
  BulkItemFailure,
  bulkValidationError,
  itemLabel,
  productBulkService,
  type BulkItemIssue,
} from '../services/productBulkService.js';
import { idempotencyKeySchema } from '../validators/community.js';
import {
  adminBannerIdSchema,
  adminOfferFlagsSchema,
  adminRestockScheduleSchema,
  adminBannerSchema,
  adminBannerUpdateSchema,
  adminCategoryIdSchema,
  adminBirthdayQuerySchema,
  adminCategorySchema,
  adminCustomerGenderSchema,
  adminCustomerBirthdaySchema,
  adminCustomerIdSchema,
  adminCustomerInternalSchema,
  adminDeleteCustomerSchema,
  adminCustomersQuerySchema,
  adminNotificationQuerySchema,
  adminSubcategoryIdSchema,
  adminOrderedIdsSchema,
  adminSubcategoryUpdateSchema,
  adminGovernorateIdSchema,
  adminGovernorateSchema,
  adminProductBulkCreateSchema,
  adminProductCreateSchema,
  adminProductPublicationSchema,
  adminProductIdSchema,
  adminProductsQuerySchema,
  adminProductUpdateSchema,
  adminSubcategorySchema,
  adminUserActiveSchema,
  adminUserIdSchema,
  adminAccountRequestIdSchema,
  adminAccountRequestsQuerySchema,
  adminResolveRequestSchema,
  adminSetCustomerPasswordSchema,
} from '../validators/admin.js';

/**
 * قيود قاعدة البيانات على المنتج يجب أن تصل للمسؤول كرسالة واضحة لا كـ500.
 * أبرزها: السعر قبل الخصم يجب أن يكون أعلى من السعر الحالي — وهو ما يمنع
 * إظهار شارة خصم بلا خصم حقيقي.
 *
 * يعيد الخطأ مترجَماً، أو كما هو إن لم يكن قيد منتج — الجملة (STEP 100)
 * تترجم به خطأ البند ثم تضيف إليه رقم المنتج.
 */
function productConstraintError(error: unknown): unknown {
  const code = (error as { code?: string }).code;
  const constraint = (error as { constraint?: string }).constraint;
  if (code === '23514' && constraint === 'products_previous_price_higher') {
    return Errors.badRequest(
      'السعر قبل الخصم يجب أن يكون أعلى من السعر الحالي',
      'INVALID_PREVIOUS_PRICE',
    );
  }
  if (code === '23514' && constraint === 'products_previous_price_needs_price') {
    return Errors.badRequest(
      'لا «سعر قبل الخصم» لمنتجٍ لم يُعلن سعره بعد',
      'INVALID_PREVIOUS_PRICE',
    );
  }
  if (code === '23514' && constraint === 'products_pair_price_offer') {
    return Errors.badRequest(
      'سعر القطعتين يجب ألا يقل عن سعر القطعة وأن يكون أقل من ضعفه — ولا عرض لمنتجٍ لم يُعلن سعره',
      'INVALID_PAIR_PRICE',
    );
  }
  // الجدولة (100): القيد في القاعدة شبكة أمانٍ تحت فحص الخادم (`assertScheduleOrder`).
  if (code === '23514' && constraint === 'products_sale_not_before_publish') {
    return Errors.badRequest('موعد البيع لا يسبق موعد الظهور', 'SALE_BEFORE_PUBLISH');
  }
  if (code === '23514') {
    return Errors.badRequest('قيمة غير صالحة لأحد حقول المنتج', 'INVALID_PRODUCT_FIELD');
  }
  if (code === '23503') {
    return Errors.badRequest('قسم أو أنمي غير موجود', 'RELATED_NOT_FOUND');
  }
  return error;
}

async function withProductConstraints<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw productConstraintError(error);
  }
}

export const adminController = {
  // ===== المنتجات =====
  createProduct: (async (req, res) => {
    const input = parse(adminProductCreateSchema, req.body);
    const product = await withProductConstraints(() =>
      adminService.createProduct(input),
    );
    return created(res, product, 'أُنشئ المنتج');
  }) as RequestHandler,

  /**
   * إنشاء منتجات مستقلة بالجملة (STEP 100) — حتى ٨٠ في معاملةٍ واحدة.
   *
   * `Idempotency-Key` إلزامي: إعادة الطلب نفسه بعد ردٍّ ضائع تعيد الدفعة نفسها
   * (200 + `Idempotency-Replayed`) لا دفعةً ثانية. أخطاء التحقق تعود كلها مرةً
   * واحدة في `error.details.items` بموضع كل بند وحقله، لا أول خطأ وحده.
   */
  createProductsBulk: (async (req, res) => {
    const header = req.get('Idempotency-Key');
    if (!header) throw Errors.badRequest('مفتاح عدم التكرار مطلوب للإنشاء بالجملة', 'IDEMPOTENCY_KEY_REQUIRED');
    const idempotencyKey = parse(idempotencyKeySchema, header);

    const parsed = adminProductBulkCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      const issues: BulkItemIssue[] = parsed.error.issues.map((issue) => {
        const [head, index, ...rest] = issue.path;
        return head === 'items' && typeof index === 'number'
          ? { index, field: rest.length > 0 ? rest.join('.') : null, message: issue.message }
          : { index: null, field: issue.path.length > 0 ? issue.path.join('.') : null, message: issue.message };
      });
      throw bulkValidationError(issues);
    }

    // سجلّ التدقيق يُكتب داخل معاملة الدفعة (بعددها ومعرّفاتها) — لا صفّ عامّ ثانٍ.
    res.locals.auditHandled = true;
    let result;
    try {
      result = await productBulkService.createProductsBulk(parsed.data, {
        adminId: req.auth!.id,
        idempotencyKey,
      });
    } catch (error) {
      if (!(error instanceof BulkItemFailure)) throw productConstraintError(error);
      const translated = productConstraintError(error.cause);
      if (!(translated instanceof AppError)) throw translated;
      throw new AppError(
        translated.statusCode,
        translated.code,
        `${itemLabel(error.index)}: ${translated.message}`,
        { items: [{ index: error.index, field: null, message: translated.message }] },
      );
    }
    if (result.replayed) {
      res.setHeader('Idempotency-Replayed', 'true');
      return ok(res, result, 'أُنشئت هذه الدفعة مسبقاً — لم تتكرّر');
    }
    return created(res, result, `أُنشئ ${result.count} منتجاً`);
  }) as RequestHandler,

  listProducts: (async (req, res) => {
    const query = parse(adminProductsQuerySchema, req.query);
    return ok(res, await adminService.listProducts(query));
  }) as RequestHandler,

  getProduct: (async (req, res) => {
    const id = parse(adminProductIdSchema, req.params).id;
    return ok(res, await adminService.getProductForEdit(id));
  }) as RequestHandler,

  updateProduct: (async (req, res) => {
    const id = parse(adminProductIdSchema, req.params).id;
    const input = parse(adminProductUpdateSchema, req.body);
    const product = await withProductConstraints(() =>
      adminService.updateProduct(id, input),
    );
    return ok(res, product, 'حُدّث المنتج');
  }) as RequestHandler,

  /** علَما العرض/الاختيار — مسار «العروض» الضيّق. */
  updateOfferFlags: (async (req, res) => {
    const id = parse(adminProductIdSchema, req.params).id;
    const input = parse(adminOfferFlagsSchema, req.body ?? {});
    const product = await withProductConstraints(() => adminService.updateProduct(id, input));
    return ok(res, product, 'حُدّث العرض');
  }) as RequestHandler,

  /** موعد التوفر — مسار «طلبات التوفر» الضيّق. */
  scheduleRestock: (async (req, res) => {
    const id = parse(adminProductIdSchema, req.params).id;
    const input = parse(adminRestockScheduleSchema, req.body ?? {});
    const product = await withProductConstraints(() => adminService.updateProduct(id, input));
    return ok(res, product, 'حُفظ موعد التوفر');
  }) as RequestHandler,

  /** نشر الآن / إخفاء / فتح البيع الآن (100). */
  productPublication: (async (req, res) => {
    const id = parse(adminProductIdSchema, req.params).id;
    const { action } = parse(adminProductPublicationSchema, req.body ?? {});
    const product = await adminService.productPublication(id, action);
    const message = { publish_now: 'نُشر المنتج', hide: 'أُخفي المنتج', start_sale: 'فُتح بيع المنتج' }[action];
    return ok(res, product, message);
  }) as RequestHandler,

  /** تنبيهات الجدولة القائمة (100). */
  productScheduleAlerts: (async (_req, res) => {
    return ok(res, await adminService.productScheduleAlerts());
  }) as RequestHandler,

  deleteProduct: (async (req, res) => {
    const id = parse(adminProductIdSchema, req.params).id;
    const data = await adminService.softDeleteProduct(id);
    return ok(res, data, 'أُخفي المنتج');
  }) as RequestHandler,

  // ===== الأقسام =====
  createCategory: (async (req, res) => {
    const input = parse(adminCategorySchema, req.body);
    const category = await adminService.createCategory(input);
    return created(res, category, 'أُنشئ القسم');
  }) as RequestHandler,

  updateCategory: (async (req, res) => {
    const id = parse(adminCategoryIdSchema, req.params).id;
    const input = parse(adminCategorySchema.partial(), req.body);
    const category = await adminService.updateCategory(id, input);
    return ok(res, category, 'حُدّث القسم');
  }) as RequestHandler,

  reorderCategories: (async (req, res) => {
    const { ids } = parse(adminOrderedIdsSchema, req.body);
    return ok(res, { items: await adminService.reorderCategories(ids) }, 'حُفظ ترتيب الأقسام');
  }) as RequestHandler,

  reorderSubcategories: (async (req, res) => {
    const id = parse(adminCategoryIdSchema, req.params).id;
    const { ids } = parse(adminOrderedIdsSchema, req.body);
    return ok(res, await adminService.reorderSubcategories(id, ids), 'حُفظ ترتيب الأقسام الفرعية');
  }) as RequestHandler,

  listCategories: (async (_req, res) => {
    const data = await adminService.listCategoriesAdmin();
    return ok(res, { items: data });
  }) as RequestHandler,

  createSubcategory: (async (req, res) => {
    const input = parse(adminSubcategorySchema, req.body);
    const subcategory = await adminService.createSubcategory(input);
    return created(res, subcategory, 'أُنشئ القسم الفرعي');
  }) as RequestHandler,

  // ===== البانرات =====
  listBanners: (async (_req, res) => {
    const data = await adminService.listBanners();
    return ok(res, { items: data });
  }) as RequestHandler,

  /** طلبات «أخبرني عند توفره» — المنتجات النافدة وسجل طلباتها. */
  restockDemand: (async (_req, res) => {
    return ok(res, await adminService.restockDemand());
  }) as RequestHandler,

  /** طلب التوفر بالألوان (088): الألوان غير المتاحة ومن ينتظرها. */
  restockVariantDemand: (async (_req, res) => {
    return ok(res, await adminService.restockVariantDemand());
  }) as RequestHandler,

  createBanner: (async (req, res) => {
    const input = parse(adminBannerSchema, req.body);
    const banner = await adminService.createBanner(input);
    return created(res, banner, 'أُنشئ البنر');
  }) as RequestHandler,

  updateBanner: (async (req, res) => {
    const id = parse(adminBannerIdSchema, req.params).id;
    const input = parse(adminBannerUpdateSchema, req.body);
    const banner = await adminService.updateBanner(id, input);
    return ok(res, banner, 'حُدّث البنر');
  }) as RequestHandler,

  deleteBanner: (async (req, res) => {
    const id = parse(adminBannerIdSchema, req.params).id;
    const data = await adminService.deleteBanner(id);
    return ok(res, data, 'حُذف البنر');
  }) as RequestHandler,

  deleteCategory: (async (req, res) => {
    const id = parse(adminCategoryIdSchema, req.params).id;
    return ok(res, await adminService.deleteCategory(id), 'حُذف القسم');
  }) as RequestHandler,

  updateSubcategory: (async (req, res) => {
    const id = parse(adminSubcategoryIdSchema, req.params).id;
    const input = parse(adminSubcategoryUpdateSchema, req.body);
    return ok(res, await adminService.updateSubcategory(id, input), 'حُدّث القسم الفرعي');
  }) as RequestHandler,

  deleteSubcategory: (async (req, res) => {
    const id = parse(adminSubcategoryIdSchema, req.params).id;
    return ok(res, await adminService.deleteSubcategory(id), 'حُذف القسم الفرعي');
  }) as RequestHandler,

  // ===== المحافظات =====
  listGovernorates: (async (_req, res) => {
    const data = await adminService.listGovernorates();
    return ok(res, { items: data });
  }) as RequestHandler,

  createGovernorate: (async (req, res) => {
    const input = parse(adminGovernorateSchema, req.body);
    const governorate = await adminService.createGovernorate(input);
    return created(res, governorate, 'أُنشئت المحافظة');
  }) as RequestHandler,

  updateGovernorate: (async (req, res) => {
    const id = parse(adminGovernorateIdSchema, req.params).id;
    const input = parse(adminGovernorateSchema.partial(), req.body);
    const governorate = await adminService.updateGovernorate(id, input);
    return ok(res, governorate, 'حُدّثت المحافظة');
  }) as RequestHandler,

  // ===== الطلبات =====
  listOrders: (async (req, res) => {
    const { page, limit } = parse(paginationSchema, { page: req.query.page, limit: req.query.limit });
    // `listOrdersSchema` هو نفسه الذي يستخدمه مسار العميل — فلترة الحالة
    // معرَّفة مرة واحدة. البديل السابق كان
    // `updateOrderStatusSchema.partial()`، و`updateOrderStatusSchema` يحمل
    // ‎.refine()‎ (سبب الرفض إلزامي)، و‎Zod‎ يرفض ‎.partial()‎ على كائن فيه
    // تنقيح — فكان كل نداء لهذا المسار يرمي ويعود 500.
    const { status } = parse(listOrdersSchema, { status: req.query.status });
    const data = await adminService.listOrders(status, page, limit);
    return ok(res, data);
  }) as RequestHandler,

  getOrder: (async (req, res) => {
    const { id } = parse(adminOrderIdParamSchema, req.params);
    const order = await adminService.getOrder(id);
    return ok(res, order);
  }) as RequestHandler,

  updateOrderStatus: (async (req, res) => {
    const { id } = parse(adminOrderIdParamSchema, req.params);
    const input = parse(updateOrderStatusSchema, req.body);
    const order = await adminService.updateOrderStatus(req.auth!.id, id, input.status, input.note);
    return ok(res, order, 'حُدّثت حالة الطلب');
  }) as RequestHandler,

  /** إعادة جدولة تذكير الاستلام لطلب واحد. */
  rescheduleReminder: (async (req, res) => {
    const { id } = parse(adminOrderIdParamSchema, req.params);
    const input = parse(rescheduleReminderSchema, req.body);
    const order = await orderService.rescheduleReminder(id, input);
    return ok(res, order, 'حُدّث موعد التذكير');
  }) as RequestHandler,

  /** إرسال تذكير الاستلام فوراً. */
  sendReminderNow: (async (req, res) => {
    const { id } = parse(adminOrderIdParamSchema, req.params);
    const order = await orderService.sendReminderNow(id);
    return ok(res, order, 'أُرسل الإشعار');
  }) as RequestHandler,

  // ===== المستخدمون =====
  listUsers: (async (req, res) => {
    const query = parse(adminCustomersQuerySchema, req.query);
    return ok(res, await adminService.listUsers(query));
  }) as RequestHandler,

  deleteGovernorate: (async (req, res) => {
    const id = parse(adminGovernorateIdSchema, req.params).id;
    return ok(res, await adminService.deleteGovernorate(id), 'حُذفت المحافظة');
  }) as RequestHandler,

  // ===== نقاط المجرّة (قراءة فقط) =====

  customerPoints: (async (req, res) => {
    const id = parse(adminCustomerIdSchema, req.params).id;
    return ok(res, await adminService.customerPoints(id));
  }) as RequestHandler,

  pointsSummary: (async (_req, res) => {
    return ok(res, await adminService.pointsSummary());
  }) as RequestHandler,

  // ===== الإشعارات (قراءة فقط) =====

  listNotifications: (async (req, res) => {
    const query = parse(adminNotificationQuerySchema, req.query);
    return ok(res, await adminService.listNotifications(query));
  }) as RequestHandler,

  notificationStats: (async (_req, res) => {
    return ok(res, await adminService.notificationStats());
  }) as RequestHandler,

  /**
   * الزبائن حسب حالة عيد الميلاد.
   *
   * الافتراضي يبقى المسجَّلين وحدهم حتى لا يتبدّل ما تعرضه الشاشة الحالية
   * بلا طلب؛ بقية المرشِّحات (اليوم/قريباً/مؤخّراً/غير مسجّل) صريحة.
   */
  listBirthdayCustomers: (async (req, res) => {
    const query = parse(adminBirthdayQuerySchema, req.query);
    return ok(res, await adminService.listBirthdayCustomers(query));
  }) as RequestHandler,

  setUserActive: (async (req, res) => {
    const { id } = parse(adminUserIdSchema, req.params);
    // Express 5 يترك `req.body` غير معرَّف لطلبٍ بلا جسم (نسخة لوحة أقدم).
    const { isActive } = parse(adminUserActiveSchema, req.body ?? {});
    const data = await adminService.setUserActive(id, isActive);
    return ok(res, data, 'حُدّثت حالة المستخدم');
  }) as RequestHandler,

  // ===== ملفّ الزبون وطلبات الحساب =====

  customerDetail: (async (req, res) => {
    const { id } = parse(adminCustomerIdSchema, req.params);
    return ok(res, await adminService.getCustomerDetail(id));
  }) as RequestHandler,

  /** [STEP 97] أجهزة الزبون وتفضيلاته وآخر دفعاته — قراءة فقط. */
  customerPush: (async (req, res) => {
    const { id } = parse(adminCustomerIdSchema, req.params);
    return ok(res, await adminService.customerPushOverview(id));
  }) as RequestHandler,

  /**
   * المسؤول يضع كلمة مرور جديدة **دائمة** للزبون بعد تحقّق واتساب.
   * الردّ لا يحمل كلمة المرور بأي صورة.
   */
  setCustomerPassword: (async (req, res) => {
    const { id } = parse(adminCustomerIdSchema, req.params);
    const input = parse(adminSetCustomerPasswordSchema, req.body);
    const auth = req.auth!;
    const data = await adminService.setCustomerPassword(id, auth.id, input, {
      requireRequest: !auth.isSuperAdmin && !auth.permissions.includes('customers'),
    });
    return ok(res, data, 'وُضعت كلمة المرور الجديدة — بلّغها الزبون عبر واتساب');
  }) as RequestHandler,

  /** إكمال جنس حسابٍ قديم بعد تحقّق واتساب — السجلّ يُكتب في معاملة الخدمة. */
  completeCustomerGender: (async (req, res) => {
    res.locals.auditHandled = true;
    const { id } = parse(adminCustomerIdSchema, req.params);
    const { gender } = parse(adminCustomerGenderSchema, req.body ?? {});
    const data = await adminService.completeCustomerGender(id, req.auth!.id, gender);
    return ok(res, data, 'أُكمل جنس الحساب');
  }) as RequestHandler,

  /** تصحيح تاريخ ميلادٍ محفوظ (STEP 76 D1) — بسببٍ مسجَّل في سجلّ التدقيق. */
  correctCustomerBirthday: (async (req, res) => {
    res.locals.auditHandled = true;
    const { id } = parse(adminCustomerIdSchema, req.params);
    const input = parse(adminCustomerBirthdaySchema, req.body ?? {});
    const data = await adminService.correctCustomerBirthday(id, req.auth!.id, input);
    return ok(res, data, data.changed ? 'صُحِّح تاريخ الميلاد' : 'التاريخ نفسه محفوظ — لا تغيير');
  }) as RequestHandler,

  /** تعليم الحساب داخلياً/اختبارياً — للمسؤول الأعلى، بسببٍ مسجَّل. */
  /** حذف حساب زبون — المسؤول الأعلى، بكلمة مروره (قرار المالك 2026-12-14). */
  deleteCustomer: (async (req, res) => {
    res.locals.auditHandled = true;
    const { id } = parse(adminCustomerIdSchema, req.params);
    const input = parse(adminDeleteCustomerSchema, req.body ?? {});
    const data = await adminCustomerDeletionService.deleteCustomer(req.auth!, id, input);
    return ok(res, data, 'حُذف حساب الزبون');
  }) as RequestHandler,

  setCustomerInternal: (async (req, res) => {
    res.locals.auditHandled = true;
    const { id } = parse(adminCustomerIdSchema, req.params);
    const input = parse(adminCustomerInternalSchema, req.body ?? {});
    const data = await adminService.setCustomerInternal(id, req.auth!.id, input);
    return ok(res, data, data.isInternalAccount ? 'عُلِّم الحساب داخلياً — خارج التحليلات' : 'أُعيد الحساب إلى التحليلات');
  }) as RequestHandler,

  listAccountRequests: (async (req, res) => {
    const query = parse(adminAccountRequestsQuerySchema, req.query);
    return ok(res, await adminService.listAccountRequests(query));
  }) as RequestHandler,

  accountRequestDetail: (async (req, res) => {
    const { id } = parse(adminAccountRequestIdSchema, req.params);
    return ok(res, await adminService.getAccountRequest(id));
  }) as RequestHandler,

  approveAccountRequest: (async (req, res) => {
    const { id } = parse(adminAccountRequestIdSchema, req.params);
    const { note } = parse(adminResolveRequestSchema, req.body ?? {});
    const data = await adminService.approveAccountRequest(id, req.auth!.id, note);
    return ok(res, data, 'تمت الموافقة — الحساب مفعَّل');
  }) as RequestHandler,

  rejectAccountRequest: (async (req, res) => {
    const { id } = parse(adminAccountRequestIdSchema, req.params);
    const { note } = parse(adminResolveRequestSchema, req.body ?? {});
    const data = await adminService.rejectAccountRequest(id, req.auth!.id, note);
    return ok(res, data, 'رُفض الطلب وبقي في السجل');
  }) as RequestHandler,
};