import '../../../../core/l10n/content_text.dart';
import '../../../../core/network/media_url.dart';
import 'product_variant.dart';

export 'product_variant.dart';

/// حالة توفّر المنتج كما يراها الزبون.
///
/// [CRITICAL] المخزون هو مصدر الحقيقة، لا التاريخ. `restockAt` **موعد
/// متوقَّع** لا وعدٌ ولا مؤقّت: إن وصلت بضاعة قبله صار المنتج متوفراً فوراً
/// وسقط الموعد من العرض، وإن مضى الموعد ولم تصل بضاعة بقي المنتج غير متوفر.
/// لذلك يُقرأ `stock` أولاً دائماً، ولا يُستشار التاريخ إلا حين يكون
/// المخزون صفراً.
enum ProductAvailability {
  /// مخزون موجب — يُضاف إلى السلة.
  available,

  /// مخزون صفر **مع** موعد متوقَّع — «قريباً يتوفر».
  comingSoon,

  /// مخزون صفر بلا موعد — «غير متوفر».
  unavailable,

  /// «قريباً — السعر يُعلن لاحقاً» (084): يُعرض ولا يُشترى مهما كان المخزون.
  /// لا حالة مخزون ولا «أخبرني عند توفره» — كما في المتجر على الويب.
  priceComingSoon;

  bool get canAddToCart => this == ProductAvailability.available;

  /// هل يُعرض إجراء «أخبرني عند توفره»؟ في الحالتين غير المتوفرتين.
  bool get showsRestockAction =>
      this == ProductAvailability.comingSoon ||
      this == ProductAvailability.unavailable;
}

class Product {
  const Product({
    required this.id,
    required this.nameAr,
    required this.price,
    this.priceAnnounced = true,
    this.descriptionAr = '',
    required this.images,
    this.categoryId,
    this.categoryName,
    this.subcategoryId,
    this.subcategory,
    this.rating,
    this.reviewCount,
    this.options,
    this.stock = 0,
    this.inFavorites = false,
    this.isOffer = false,
    this.isSelected = false,
    this.previousPrice,
    this.discountPercent,
    this.hasDeliveryPromo = false,
    this.deliveryPromoAmount = 0,
    this.franchiseIds = const [],
    this.restockAt,
    this.pairPrice,
    this.campaignDiscount,
    this.campaignEndsAt,
    this.variants = const [],
    this.variantKind = VariantKind.color,
    this.saleStartsAt,
  });

  final String id;

  // ═══ المحتوى ═══
  //
  // [I18N] اسم المنتج ووصفه محتوى تجاري **عربيٌّ في كل لغة واجهة**
  // (2026-11-23، تقاعد المحتوى الكردي — انظر [ContentText]). الواجهة الكردية
  // تترجم نصوصها هي، لا اسم المنتج.

  /// اسم المنتج — حاضرٌ دائماً.
  final String nameAr;

  /// وصف المنتج — قد يكون فارغاً لمنتجٍ قديم أو لسطر سلة/طلب.
  final String descriptionAr;

  /// [price] صالحٌ للعرض والشراء؟ `false` = «السعر يُعلن لاحقاً» (084).
  ///
  /// [CRITICAL] حين يكون `false` فـ[price] صفرٌ نائب لا سعر: لا يُعرض ولا
  /// يُحسب به. الخادم يرفض إضافته إلى السلة (`PRODUCT_NOT_PRICED`)، والتطبيق
  /// لا يعرض زرّ الإضافة أصلاً ([availability]). التطبيق يطلب هذه المنتجات
  /// صراحةً (`X-OG-Unpriced: 1`)؛ النسخ الأقدم لا تطلبها فلا تصلها.
  final bool priceAnnounced;

  final double price;
  final List<String> images;
  final String? categoryId;
  final String? categoryName;

  /// معرّف القسم الفرعي (يُصدّره الخادم في قوائم المنتجات).
  final String? subcategoryId;

  /// اسم القسم الفرعي الذي ينتمي إليه المنتج (تيشيرتات، هوديات، ...).
  final String? subcategory;
  final double? rating;
  final int? reviewCount;
  final List<ProductOption>? options;

  /// الكمية المتبقية في المخزون.
  final int stock;
  final bool inFavorites;

  /// شارة «عرض» — يرسلها الخادم في الكتالوج.
  final bool isOffer;

  /// شارة «مختار» — يرسلها الخادم في الكتالوج.
  final bool isSelected;

  /// السعر قبل الخصم — يرسله الخادم فقط عند وجود خصم حقيقي، وإلا `null`.
  final double? previousPrice;

  /// نسبة الخصم يحسبها الخادم من السعرين؛ `null` يعني لا خصم.
  final int? discountPercent;

  /// ترويج توصيل يضبطه المسؤول على المنتج.
  final bool hasDeliveryPromo;

  /// قيمة خصم التوصيل عن كل قطعة — القيمة المعتمدة، والخادم هو من يطبّقها.
  final double deliveryPromoAmount;

  /// سعر قطعتين من المنتج نفسه (085)؛ `null` = لا عرض. الخادم وحده يحسب به —
  /// التطبيق يعرض `lineTotal` كما وصل، ويُرسل هذه القيمة في `expectedPrices`
  /// ليُرفض الطلب إن تغيّر العرض بعد المراجعة.
  final double? pairPrice;

  /// خصم حملة «العروض والخصومات» الساري الآن على القطعة (102)؛ `null` = لا
  /// حملة. [price] **بعده** و[previousPrice] قبله — الخادم يحسبهما، والتطبيق
  /// يعرضهما ولا يطرح شيئاً. في الطلب: لقطة الخصم ساعة إنشائه.
  final double? campaignDiscount;

  /// موعد انتهاء الحملة (بتوقيت الخادم)؛ `null` = بلا انتهاء أو لا حملة.
  final DateTime? campaignEndsAt;

  /// هل الخصم المعروض خصمُ حملة؟
  bool get hasCampaign => campaignDiscount != null && campaignDiscount! > 0;

  /// الأنمي/الامتيازات المرتبطة بالمنتج.
  final List<String> franchiseIds;

  /// ألوان المنتج (STEP 74) بترتيب `sortOrder`، الفعّالة وغير الفعّالة كما
  /// أرسلها الخادم. `[]` = منتجٌ قديم بلا ألوان.
  final List<ProductVariant> variants;

  /// ما تمثّله [variants] للزبون (090) — يسمّي المحدّد لا غير.
  final VariantKind variantKind;

  /// صورة المنتج في البطاقات والقوائم: أولى صوره العامة كما كانت، وإن لم
  /// تكن له صورٌ عامة فصورة أول لونٍ فعّال (STEP 74) — فلا يُضطرّ المسؤول إلى
  /// رفع صورة اللون مرّةً ثانية صورةً عامة كي لا تظهر البطاقة فارغة.
  String? get coverImage {
    for (final url in images) {
      if (url.trim().isNotEmpty) return url;
    }
    for (final colour in activeVariants) {
      final url = colour.imageUrl;
      if (url != null && url.trim().isNotEmpty) return url;
    }
    return null;
  }

  /// هل هذا منتجٌ بألوان؟ — يكفي لونٌ واحد ولو غير فعّال (قاعدة العقد).
  bool get hasVariants => variants.isNotEmpty;

  /// الألوان التي يراها الزبون: الفعّالة وحدها، بترتيبها.
  List<ProductVariant> get activeVariants {
    final active = [for (final v in variants) if (v.isActive) v];
    active.sort((a, b) => a.sortOrder.compareTo(b.sortOrder));
    return active;
  }

  /// اللون [id] إن كان فعّالاً، وإلا `null`.
  ProductVariant? activeVariantById(String? id) {
    if (id == null) return null;
    for (final v in variants) {
      if (v.id == id && v.isActive) return v;
    }
    return null;
  }

  /// الموعد المتوقَّع لعودة التوفر — يضبطه المسؤول، و`null` يعني «بلا موعد».
  ///
  /// إرشاديٌّ محض: لا يُغيّر المخزون ولا يفتح الشراء ولا يُشغّل إشعاراً.
  /// الإشعار يقع حين يصير المخزون موجباً فعلاً (`restockService`).
  final DateTime? restockAt;

  /// موعد فتح البيع لمنتجٍ «قريباً» مجدول (100) — `null` = يُباع (أو بلا موعد).
  ///
  /// [CRITICAL] الخادم يرسله **ما دام البيع لم يُفتح** ويُخفي معه السعر
  /// (`price: null`)، فالمنتج «السعر لم يُعلن» ([priceAnnounced] = `false`) ولا
  /// يُشترى — الحارس القائم نفسه. هذا الحقل يغيّر ما يُقال فقط: موعد البيع بدل
  /// «السعر لم يُعلن». لا يُقارَن بساعة الجهاز: ساعةٌ متقدّمة لا تفتح شراءً،
  /// والخادم يرفضه أصلاً (`PRODUCT_NOT_ON_SALE`).
  final DateTime? saleStartsAt;

  /// هل يملك المنتج خصماً حقيقياً مدعوماً ببيانات الخادم؟
  bool get hasDiscount =>
      previousPrice != null &&
      discountPercent != null &&
      previousPrice! > price;

  double get discountedPrice => price;

  /// منتجٌ بألوانٍ كلّها غير فعّالة غير متوفر مهما قال المخزون (العقد §2).
  bool get inStock =>
      stock > 0 && (variants.isEmpty || activeVariants.isNotEmpty);

  /// الكمية المخفية عن الزبون؛ لا تظهر إلا عند انخفاض المخزون إلى 3 قطع أو أقل.
  bool get lowStock => inStock && stock <= 3;

  /// [CRITICAL] الحساب **الوحيد** لحالة التوفر في التطبيق.
  ///
  /// كل شاشة تقرأ هذا ولا تعيد اشتقاقه من `stock` و`restockAt` بنفسها:
  /// شرطان متطابقان مكتوبان في عشر شاشات يتباعدان أول مرة يُعدَّل أحدها،
  /// فتقول البطاقة «قريباً» وتقول التفاصيل «غير متوفر» عن المنتج نفسه.
  ProductAvailability get availability {
    // بلا سعرٍ معلن لا يُشترى ولو وُجد المخزون — يسبق كل شيء.
    if (!priceAnnounced) return ProductAvailability.priceComingSoon;
    if (inStock) return ProductAvailability.available;
    return restockAt == null
        ? ProductAvailability.unavailable
        : ProductAvailability.comingSoon;
  }

  /// الموعد المعروض للزبون — `null` ما دام المنتج متوفراً.
  ///
  /// [CRITICAL] المتوفر لا يحمل موعداً حتى لو بقيت القيمة في القاعدة: عرضُ
  /// «متوقع التوفر ١٥/١٠» على منتجٍ يمكن شراؤه الآن تناقضٌ صريح. المسؤول قد
  /// يستلم البضاعة قبل موعده ولا يمسح التاريخ، وهذه الحالة هي القاعدة لا
  /// الاستثناء.
  ///
  /// والمنتج الذي لم يُعلن سعره يُعرض موعده المتوقَّع ما دام قادماً: لا يُشترى
  /// الآن، فالموعد معلومةٌ للزبون لا تناقض. الموعد الذي مضى لا يُعرض عليه.
  DateTime? get displayRestockAt => switch (availability) {
    ProductAvailability.comingSoon => restockAt,
    ProductAvailability.priceComingSoon
        when restockAt != null && restockAt!.isAfter(DateTime.now()) =>
      restockAt,
    _ => null,
  };

  /// «ذكرني» (2026-11-20): منتجٌ لم يُعلن سعره وموعد توفره المتوقَّع قادم.
  ///
  /// الشرط نفسه في الخادم (`isReminderEligible`) والمتجر — والمنتج فعّالٌ
  /// ضمناً: الكتالوج لا يعيد الموقوف للزبون. بلا موعدٍ أو بموعدٍ مضى لا زرّ:
  /// يبقى «السعر لم يُعلن بعد» معطَّلاً كما كان.
  bool remindMeEligibleAt(DateTime now) =>
      !priceAnnounced && restockAt != null && restockAt!.isAfter(now);

  bool get remindMeEligible => remindMeEligibleAt(DateTime.now());

  factory Product.fromJson(Map<String, dynamic> json) {
    // الحقل الصريح أولاً؛ `name`/`description` لردٍّ أقدم لا يحمل غيرهما.
    final name = ContentText.fromJson(json, arKey: 'nameAr', legacyKey: 'name');
    final description = ContentText.fromJson(
      json,
      arKey: 'descriptionAr',
      legacyKey: 'description',
    );
    return Product(
      id: json['id']?.toString() ?? '',
      nameAr: name.ar,
      // `null` = لم يُعلن بعد (084). الصفر النائب لا يُعرض — انظر [priceAnnounced].
      price: (json['price'] as num?)?.toDouble() ?? 0,
      priceAnnounced: !json.containsKey('price') || json['price'] != null,
      descriptionAr: description.ar,
      images: resolveMediaUrls(json['images'] as List?),
      categoryId: json['categoryId']?.toString(),
      categoryName: json['categoryName'] as String?,
      subcategoryId: json['subcategoryId']?.toString(),
      subcategory: json['subcategory'] as String?,
      rating: (json['rating'] as num?)?.toDouble(),
      reviewCount: json['reviewCount'] as int?,
      options: (json['options'] as List?)
          ?.map((e) => ProductOption.fromJson(e as Map<String, dynamic>))
          .toList(),
      stock: json['stock'] as int? ?? 0,
      inFavorites: json['inFavorites'] as bool? ?? false,
      isOffer: json['isOffer'] as bool? ?? false,
      isSelected: json['isSelected'] as bool? ?? false,
      previousPrice: (json['previousPrice'] as num?)?.toDouble(),
      discountPercent: (json['discountPercent'] as num?)?.toInt(),
      hasDeliveryPromo: json['hasDeliveryPromo'] as bool? ?? false,
      deliveryPromoAmount:
          (json['deliveryPromoAmount'] as num?)?.toDouble() ?? 0,
      franchiseIds:
          (json['franchiseIds'] as List?)?.map((e) => e.toString()).toList() ??
          const [],
      // الخادم يرسله ISO-8601 أو `null`. نصٌّ معطوب يُقرأ `null` لا يرمي:
      // موعدٌ إرشادي لا يستحق إسقاط صفحة المنتج.
      restockAt: DateTime.tryParse(json['restockAt']?.toString() ?? '')?.toLocal(),
      // «قريباً» المجدول (100) — خادمٌ أقدم لا يرسله.
      saleStartsAt: DateTime.tryParse(
        json['availableForSaleAt']?.toString() ?? '',
      )?.toLocal(),
      pairPrice: (json['pairPrice'] as num?)?.toDouble(),
      // حملة الخصم (102) — الخادم يرسل `price` بعد الخصم و`previousPrice` قبله.
      campaignDiscount: _campaignOf(json)?['amount'] is num
          ? (_campaignOf(json)!['amount'] as num).toDouble()
          : null,
      campaignEndsAt: DateTime.tryParse(
        _campaignOf(json)?['endsAt']?.toString() ?? '',
      ),
      // غيابُ الحقل (خادمٌ أقدم) أو `[]` = منتجٌ قديم.
      variants:
          (json['variants'] as List?)
              ?.whereType<Map<String, dynamic>>()
              .map(ProductVariant.fromJson)
              .toList() ??
          const [],
      variantKind: VariantKind.parse(json['variantKind']),
    );
  }

  static Map<String, dynamic>? _campaignOf(Map<String, dynamic> json) {
    final campaign = json['campaign'];
    return campaign is Map<String, dynamic> ? campaign : null;
  }

  Product copyWith({bool? inFavorites}) {
    return Product(
      id: id,
      nameAr: nameAr,
      price: price,
      priceAnnounced: priceAnnounced,
      descriptionAr: descriptionAr,
      images: images,
      categoryId: categoryId,
      categoryName: categoryName,
      subcategoryId: subcategoryId,
      subcategory: subcategory,
      rating: rating,
      reviewCount: reviewCount,
      options: options,
      stock: stock,
      inFavorites: inFavorites ?? this.inFavorites,
      isOffer: isOffer,
      isSelected: isSelected,
      previousPrice: previousPrice,
      discountPercent: discountPercent,
      hasDeliveryPromo: hasDeliveryPromo,
      deliveryPromoAmount: deliveryPromoAmount,
      restockAt: restockAt,
      franchiseIds: franchiseIds,
      pairPrice: pairPrice,
      campaignDiscount: campaignDiscount,
      campaignEndsAt: campaignEndsAt,
      variants: variants,
      variantKind: variantKind,
      saleStartsAt: saleStartsAt,
    );
  }
}

class ProductOption {
  const ProductOption({required this.name, required this.values});

  final String name;
  final List<String> values;

  factory ProductOption.fromJson(Map<String, dynamic> json) {
    return ProductOption(
      name: json['name'] as String? ?? '',
      values:
          (json['values'] as List?)?.map((e) => e.toString()).toList() ??
          const [],
    );
  }
}
