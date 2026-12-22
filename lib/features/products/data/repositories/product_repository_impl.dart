import '../../../../core/constants/api_endpoints.dart';
import '../../../../core/network/api_client.dart';
import '../../domain/entities/category.dart';
import '../../domain/entities/home_data.dart';
import '../../domain/entities/product.dart';
import '../../domain/entities/product_sort.dart';
import '../../domain/entities/product_page.dart';
import '../../domain/repositories/product_repository.dart';

/// تنفيذ مستودع المنتجات عبر الـ API الحقيقي.
class ProductRepositoryImpl implements TrackedProductRepository {
  ProductRepositoryImpl({ApiClient? api}) : _api = api ?? ApiClient();

  final ApiClient _api;

  @override
  Future<HomeData> fetchHome() async {
    final data = await _api.get(ApiEndpoints.homeData)
        as Map<String, dynamic>;
    return HomeData.fromJson(data);
  }

  @override
  Future<ProductPage> fetchProducts({
    int page = 1,
    int limit = 20,
    String? categoryId,
    String? subcategoryId,
  }) async {
    final data = await _api.get(ApiEndpoints.products, query: {
      'page': page,
      'limit': limit,
      'categoryId': ?categoryId,
      'subcategoryId': ?subcategoryId,
    }) as Map<String, dynamic>;
    return ProductPage.fromJson(data);
  }

  @override
  Future<List<Category>> fetchCategories() async {
    final data = await _api.get(ApiEndpoints.categories)
        as Map<String, dynamic>;
    return (data['items'] as List? ?? const [])
        .map((e) => Category.fromJson(e as Map<String, dynamic>))
        .toList();
  }

  @override
  Future<List<Product>> fetchCategoryProducts(
    String categoryId, {
    ProductSort? sort,
  }) async {
    // [CRITICAL] كل الصفحات لا الأولى وحدها: الشاشة تُصفّي الأقسام الفرعية من
    // هذه القائمة، فالوقوف عند ٥٠ (حدّ الخادم) كان يُخفي ما بعدها ويُظهر قسماً
    // فرعياً كاملاً فارغاً. فشل أي صفحةٍ يُرمى — لا قائمة ناقصة بصمت.
    final products = <Product>[];
    final seen = <String>{};
    for (var page = 1; ; page++) {
      final query = <String, dynamic>{
        'page': page,
        'limit': 50,
        if (categoryId.isNotEmpty && categoryId != 'all')
          'categoryId': categoryId,
        // الترتيب يتم على الخادم ليشمل الكتالوج كله لا الصفحة المحمّلة فقط.
        if (sort != null) 'sort': sort.apiValue,
      };
      final data = await _api.get(ApiEndpoints.categoryProducts, query: query)
          as Map<String, dynamic>;
      final result = ProductPage.fromJson(data);
      // منتجٌ أُضيف بين طلبين يزيح القائمة فيتكرّر آخر الصفحة — يظهر مرة.
      products.addAll(result.items.where((p) => seen.add(p.id)));
      if (!result.hasMore || result.items.isEmpty) return products;
    }
  }

  @override
  Future<ProductPage> searchProducts(
    String query, {
    int page = 1,
    int limit = 20,
    Map<String, String>? headers,
  }) async {
    final data = await _api.get(ApiEndpoints.search, query: {
      'q': query,
      'page': page,
      'limit': limit,
    }, headers: headers) as Map<String, dynamic>;
    return ProductPage.fromJson(data);
  }

  @override
  Future<Product> fetchProductDetails(
    String id, {
    Map<String, String>? headers,
  }) async {
    final data = await _api.get(
      '${ApiEndpoints.productDetails}$id',
      headers: headers,
    ) as Map<String, dynamic>;
    return Product.fromJson(data);
  }
}