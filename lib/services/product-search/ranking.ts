import { ProductSearchResult, SearchRankWeights, DEFAULT_SEARCH_WEIGHTS, ParsedAgeQuery } from './types';
import { parseAgeQuery, ageMatchesQuery, extractProductAgeRange, tokenizeQuery, normalizeQuery } from './normalization';

export function calculateSearchScore(
  product: ProductSearchResult,
  query: string,
  parsedAge: ParsedAgeQuery,
  weights: SearchRankWeights = DEFAULT_SEARCH_WEIGHTS
): { score: number; matched_fields: string[] } {
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0) return { score: 0, matched_fields: [] };

  const name = product.name.toLowerCase();
  const shortDesc = (product.short_description || '').toLowerCase();
  const longDesc = (product.description || '').toLowerCase();
  const sku = (product.sku || '').toLowerCase();
  const tags = product.tags.map(t => t.toLowerCase());
  const categoryName = product.category?.name.toLowerCase() || '';
  
  const variantText = product.variants
    .filter(v => v.active)
    .map(v => [
      v.color, v.size, v.material, v.custom_value, v.sku
    ].filter(Boolean).join(' ')).join(' ').toLowerCase();

  let score = 0;
  const matched_fields: string[] = [];

  for (const token of tokens) {
    if (token.length < 2) continue;
    const escaped = escapeRegExp(token);
    const isWordMatch = new RegExp(`\\b${escaped}\\b`, 'i').test(name);
    const isWordStart = new RegExp(`\\b${escaped}`, 'i').test(name);

    // 1. Exact title match
    if (name === token) {
      score += weights.titleExact;
      matched_fields.push('title:exact');
    }
    // 2. Title prefix match
    else if (name.startsWith(token)) {
      score += weights.titlePrefix;
      matched_fields.push('title:prefix');
    }
    // 3. Strong title keyword match (word boundary)
    else if (isWordMatch) {
      score += weights.titleKeyword;
      matched_fields.push('title:keyword');
    }
    // 3b. Title word-start match (e.g. "sweat" matches "sweatshirt")
    else if (isWordStart) {
      score += Math.round(weights.titleKeyword * 0.6);
      matched_fields.push('title:word-start');
    }
    // 4. Title partial match inside a word (e.g. "miu" inside "premium")
    // Only allow for tokens >= 4 chars to avoid false positives on 2-3 char tokens
    else if (name.includes(token)) {
      if (token.length >= 4) {
        score += weights.titlePartial;
        matched_fields.push('title:partial');
      }
    }

    // 5. Variant match (word boundary first, then partial if >= 4 chars)
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(variantText)) {
      score += weights.variantExact;
      matched_fields.push('variant:exact');
    } else if (new RegExp(`\\b${escaped}`, 'i').test(variantText) || (token.length >= 4 && variantText.includes(token))) {
      score += weights.variantPartial;
      matched_fields.push('variant:partial');
    }

    // 7. SKU exact / prefix match (high priority for exact SKU searches)
    if (sku === token || (sku && sku.startsWith(token))) {
      score += weights.sku;
      matched_fields.push('sku');
    } else if (sku && sku.includes(token) && token.length >= 3) {
      score += Math.round(weights.sku * 0.5);
      matched_fields.push('sku:partial');
    }

    // 8. Short description match (prefer word boundary / word start)
    if (new RegExp(`\\b${escaped}`, 'i').test(shortDesc)) {
      score += weights.short_description;
      matched_fields.push('short_desc');
    } else if (token.length >= 4 && shortDesc.includes(token)) {
      score += Math.round(weights.short_description * 0.5);
      matched_fields.push('short_desc:partial');
    }

    // 9. Tags match (prefer word boundary / word start)
    if (tags.some(t => new RegExp(`\\b${escaped}`, 'i').test(t))) {
      score += weights.tags;
      matched_fields.push('tags');
    } else if (token.length >= 4 && tags.some(t => t.includes(token))) {
      score += Math.round(weights.tags * 0.5);
      matched_fields.push('tags:partial');
    }

    // 10. Category match
    if (new RegExp(`\\b${escaped}`, 'i').test(categoryName)) {
      score += weights.category;
      matched_fields.push('category');
    }

    // 11. Long description match (lowest weight, only for 4+ chars)
    if (token.length >= 4 && longDesc.includes(token)) {
      score += weights.long_description;
      matched_fields.push('long_desc');
    }
  }

  // Age matching bonus
  const productAge = extractProductAgeRange(product);
  if (productAge) {
    const ageMatch = ageMatchesQuery(productAge.min, productAge.max, parsedAge);
    if (ageMatch.exact) {
      score += weights.ageExact;
      matched_fields.push('age:exact');
    } else if (ageMatch.compatible) {
      score += weights.ageCompatible;
      matched_fields.push('age:compatible');
    }
  }

  // Deduplicate matched fields
  const uniqueMatchedFields = [...new Set(matched_fields)];

  return { score, matched_fields: uniqueMatchedFields };
}

export function rankSearchResults(
  products: ProductSearchResult[],
  query: string,
  weights?: SearchRankWeights
): ProductSearchResult[] {
  const parsedAge = parseAgeQuery(query);
  const normalizedQuery = normalizeQuery(query);

  return products
    .map(product => {
      const { score, matched_fields } = calculateSearchScore(product, normalizedQuery, parsedAge, weights);
      return { ...product, score, matched_fields };
    })
    .sort((a, b) => {
      // Primary: score descending
      if (b.score !== a.score) return b.score - a.score;
      // Tie-breaker: featured first
      if (b.is_featured !== a.is_featured) return b.is_featured ? 1 : -1;
      // Tie-breaker: in stock first
      if ((b.stock > 0) !== (a.stock > 0)) return b.stock > 0 ? 1 : -1;
      // Tie-breaker: newer first
      return 0;
    });
}

function escapeRegExp(string: string): string {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildSearchTsVector(product: {
  name?: string;
  short_description?: string;
  description?: string;
  sku?: string;
  tags?: string[];
  category?: { name?: string };
  variants?: Array<{
    active?: boolean;
    color?: string;
    size?: string;
    material?: string;
    custom_value?: string;
    sku?: string;
  }>;
}): string {
  const parts: string[] = [];
  
  if (product.name) parts.push(product.name);
  if (product.short_description) parts.push(product.short_description);
  if (product.description) parts.push(product.description);
  if (product.sku) parts.push(product.sku);
  if (product.tags?.length) parts.push(product.tags.join(' '));
  if (product.category?.name) parts.push(product.category.name);
  
  if (product.variants?.length) {
    const variantParts = product.variants
      .filter((v) => v.active)
      .map((v) => [v.color, v.size, v.material, v.custom_value, v.sku].filter(Boolean).join(' '))
      .join(' ');
    if (variantParts) parts.push(variantParts);
  }

  return parts.join(' ');
}