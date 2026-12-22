// شاشة القسم تعرض منتجات القسم كلّها، لا أول ٥٠.
//
// [CRITICAL REGRESSION GUARD] كان الجلب صفحةً واحدة بحدّ الخادم الأقصى (٥٠)،
// والأقسام الفرعية تُصفّى من تلك الصفحة: قسمٌ بـ٦٤ منتجاً أخفى ١٤ منها، وظهر
// قسمٌ فرعي كامل فارغاً (الإنتاج، 2026-12-22).

import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otaku_galaxy/core/network/api_client.dart';
import 'package:otaku_galaxy/features/products/data/repositories/product_repository_impl.dart';
import 'package:otaku_galaxy/features/products/domain/entities/product_sort.dart';

/// خادمٌ يرقّم [pages] كما هي، ويسجّل كل استعلام.
class _PagedAdapter implements HttpClientAdapter {
  _PagedAdapter(this.pages, {this.failOnPage, this.alwaysMore = false});

  final List<List<String>> pages;
  final int? failOnPage;
  final bool alwaysMore;
  final queries = <Map<String, dynamic>>[];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    queries.add(options.queryParameters);
    final page = int.parse('${options.queryParameters['page']}');
    final failed = page == failOnPage;
    final ids = page <= pages.length ? pages[page - 1] : const <String>[];
    return ResponseBody.fromString(
      jsonEncode(
        failed
            ? {'success': false, 'data': null, 'message': 'عطل'}
            : {
                'success': true,
                'data': {
                  'items': [
                    for (final id in ids) {'id': id, 'name': id, 'price': 1000},
                  ],
                  'page': page,
                  'limit': 50,
                  'total': pages.expand((p) => p).length,
                  'hasMore': alwaysMore || page < pages.length,
                },
                'message': null,
              },
      ),
      failed ? 500 : 200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

ProductRepositoryImpl _repository(_PagedAdapter adapter) {
  final dio = Dio(BaseOptions(baseUrl: 'https://example.test/api'))
    ..httpClientAdapter = adapter;
  return ProductRepositoryImpl(api: ApiClient(dio: dio));
}

List<String> _ids(int from, int count) => [
  for (var i = from; i < from + count; i++) 'p$i',
];

void main() {
  test('قسمٌ بـ٦٤ منتجاً يصل كاملاً وبترتيب الخادم', () async {
    final adapter = _PagedAdapter([_ids(0, 50), _ids(50, 14)]);
    final products = await _repository(
      adapter,
    ).fetchCategoryProducts('c1', sort: ProductSort.priceAsc);

    expect(products.map((p) => p.id), _ids(0, 64));
    expect(adapter.queries.map((q) => q['page']), [1, 2]);
    for (final query in adapter.queries) {
      expect(query['categoryId'], 'c1');
      expect(query['sort'], 'price_asc');
    }
  });

  test('قسمٌ في صفحةٍ واحدة لا يكلّف طلباً ثانياً', () async {
    final adapter = _PagedAdapter([_ids(0, 3)]);
    final products = await _repository(adapter).fetchCategoryProducts('c1');

    expect(products, hasLength(3));
    expect(adapter.queries, hasLength(1));
  });

  test('منتجٌ تكرّر بين صفحتين يظهر مرةً واحدة', () async {
    // منتجٌ أُضيف بين الطلبين يزيح القائمة: آخر الأولى يعود أولَ الثانية.
    final adapter = _PagedAdapter([
      ['a', 'b'],
      ['b', 'c'],
    ]);
    final products = await _repository(adapter).fetchCategoryProducts('c1');

    expect(products.map((p) => p.id), ['a', 'b', 'c']);
  });

  test('فشل صفحةٍ لاحقة خطأٌ ظاهر لا قائمةٌ ناقصة بصمت', () async {
    final adapter = _PagedAdapter([
      _ids(0, 50),
      _ids(50, 14),
    ], failOnPage: 2);

    await expectLater(
      _repository(adapter).fetchCategoryProducts('c1'),
      throwsA(anything),
    );
  });

  test('صفحةٌ فارغة تُنهي الجلب ولو قال الخادم إن هناك مزيداً', () async {
    final adapter = _PagedAdapter([_ids(0, 2)], alwaysMore: true);
    final products = await _repository(adapter).fetchCategoryProducts('c1');

    expect(products, hasLength(2));
    expect(adapter.queries, hasLength(2));
  });
}
