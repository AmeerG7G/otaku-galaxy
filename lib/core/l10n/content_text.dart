/// محتوى تجاري يأتي من الخادم — اسم منتج، وصفه، اسم تصميمه، ولقطة اسمه في
/// طلبٍ أو تقييم.
///
/// [CRITICAL] **عربيٌّ في كل لغة واجهة** (2026-11-23، تقاعد المحتوى الكردي).
/// ليس نصَّ واجهة: نصوص الواجهة («اسم المنتج»، «الوصف») في `AppStrings`
/// وتُترجم إلى الكردية؛ أما المحتوى الذي تديره لوحة التحكم فلا يُترجم ولا
/// يُختار بلغة الواجهة. الخادم لم يعد يرسل حقلاً كردياً، وهذا النوع لا يقرأ
/// واحداً — فلا تعود الكردية إلى الشاشة من ردٍّ قديمٍ مخزَّن ولا من خادمٍ أقدم.
class ContentText {
  const ContentText(this.ar);

  /// يقرأ الحقل الصريح (`nameAr` مثلاً)، وإلا الحقل القديم ([legacyKey]،
  /// `name`) لردٍّ أقدم من 066.
  factory ContentText.fromJson(
    Map<String, dynamic> json, {
    required String arKey,
    String? legacyKey,
  }) {
    return ContentText(
      json[arKey]?.toString() ??
          (legacyKey == null ? null : json[legacyKey]?.toString()) ??
          '',
    );
  }

  /// النصّ العربي — قد يكون فارغاً لوصفٍ قديم.
  final String ar;

  @override
  bool operator ==(Object other) => other is ContentText && other.ar == ar;

  @override
  int get hashCode => ar.hashCode;

  @override
  String toString() => 'ContentText($ar)';
}

/// نصّ بنرٍ اختياري — الفراغ والمسافات غياب (`null` فتعرض الواجهة نصّها
/// الافتراضي). عربيٌّ في كل لغة واجهة.
String? presentContent(String? text) {
  final trimmed = text?.trim();
  return trimmed == null || trimmed.isEmpty ? null : trimmed;
}
