import { bffError, bffJson, handleBff } from '@/lib/bff';
import { listProducts, searchProducts } from '@/lib/catalog';
import { LISTING_PAGE_SIZE, parseListingRequest } from '@/lib/listing';

/**
 * The next page of a product listing (public) — what the infinite listing
 * appends. The same API reads the server-rendered pages make (`?page=N`),
 * with the same page size, media origin and shopper IP; nothing is cached.
 */
export async function GET(request: Request) {
  return handleBff(request, { auth: false }, async () => {
    const parsed = parseListingRequest(new URL(request.url).searchParams);
    if (!parsed) return bffError(400, 'VALIDATION_ERROR', 'طلب غير صالح');
    const { source, page } = parsed;
    const result =
      source.kind === 'search'
        ? await searchProducts(source.q, page)
        : await listProducts({ page, limit: LISTING_PAGE_SIZE, categoryId: source.categoryId, subcategoryId: source.subcategoryId, sort: source.sort });
    return bffJson(200, { data: result });
  });
}
