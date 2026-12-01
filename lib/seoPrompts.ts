interface AISettings {
  brand_name: string;
  store_type: string;
  target_market: string;
  tone: string;
  language: string;
  custom_instructions: string;
  target_audiences?: string;
  product_types?: string;
  category_default_template?: string;
  product_default_template?: string;
  category_description_prompt?: string;
  category_description_limit?: number;
  product_description_prompt?: string;
  product_description_limit?: number;
  product_short_prompt?: string;
  product_short_limit?: number;
  collection_default_template?: string;
  collection_description_prompt?: string;
  collection_description_limit?: number;
}

interface SeoStoreSettings {
  store_url?: string;
  store_name?: string;
  address?: string;
  whatsapp_number?: string;
  tagline?: string;
}

/**
 * Builds the system prompt for the SEO Copywriter AI agent based on store settings
 */
export function buildSystemPrompt(settings: AISettings, storeSettings?: SeoStoreSettings | null, siteUrl?: string): string {
  const resolvedUrl = siteUrl || storeSettings?.store_url || process.env.NEXT_PUBLIC_SITE_URL || '';

  const brandName = settings.brand_name || storeSettings?.store_name || process.env.NEXT_PUBLIC_BRAND_NAME || 'Your Store';

  // Build brand info block
  let brandInfo = `Brand Name: ${brandName}`;
  if (storeSettings?.address) {
    brandInfo += `\nPhysical Address / Location: ${storeSettings.address}`;
  }
  if (storeSettings?.whatsapp_number) {
    brandInfo += `\nWhatsApp Customer Contact: +${storeSettings.whatsapp_number}`;
  }
  if (storeSettings?.tagline) {
    brandInfo += `\nBrand Tagline: ${storeSettings.tagline}`;
  }

  // Build STRICT audience instruction — explicitly tell AI who to target AND who NOT to target
  let audienceInstruction = '';
  if (settings.target_audiences && settings.target_audiences.trim()) {
    const audiences = settings.target_audiences.split(',').map(a => a.trim()).filter(Boolean);
    const hasKids = audiences.some(a => /kid|child|children|baby|babies/i.test(a));
    audienceInstruction = `\nTARGET AUDIENCE (STRICT RULE): Write EXCLUSIVELY for these audiences: ${audiences.join(', ')}.`
      + ` Do NOT write for, reference, or imply any other demographic.`
      + (!hasKids
        ? ` CRITICAL: "Kids" and "Children" are NOT in your target audience list. You MUST NEVER mention children, kids, child, toddler, baby, ages, or any child-related theme in any part of the content. Any content referencing children will be rejected.`
        : '');
  }

  // Build product types instruction
  let typesInstruction = '';
  if (settings.product_types && settings.product_types.trim()) {
    typesInstruction = `\nProduct Types Sold: ${settings.product_types}`;
  }

  // Build template guides
  let templateGuides = '';
  if (settings.category_default_template) {
    templateGuides += `\nFor category pages, base the generated "long_description" on the structural layout and style of this template (replace {{category_name}} with the actual category name):\n${settings.category_default_template}\n`;
  }
  if (settings.product_default_template) {
    templateGuides += `\nFor product pages, base the generated "long_description" on the structural layout and style of this template (replace {{product_name}} with the actual product name):\n${settings.product_default_template}\n`;
  }
  if (settings.collection_default_template) {
    templateGuides += `\nFor collection pages, base the generated "long_description" on the structural layout and style of this template (replace {{collection_name}} with the actual collection name):\n${settings.collection_default_template}\n`;
  }

  // Build custom prompt instruction block
  let customPromptInstructions = '';
  if (settings.category_description_prompt) {
    customPromptInstructions += `\n- Category Description Custom Instructions: ${settings.category_description_prompt}`;
  }
  if (settings.category_description_limit) {
    customPromptInstructions += `\n- Category Description Length: Must be approximately ${settings.category_description_limit} words.`;
  }
  if (settings.product_description_prompt) {
    customPromptInstructions += `\n- Product Description Custom Instructions: ${settings.product_description_prompt}`;
  }
  if (settings.product_description_limit) {
    customPromptInstructions += `\n- Product Description Length: Must be approximately ${settings.product_description_limit} words.`;
  }
  if (settings.product_short_prompt) {
    customPromptInstructions += `\n- Product Short Description Custom Instructions: ${settings.product_short_prompt}`;
  }
  if (settings.product_short_limit) {
    customPromptInstructions += `\n- Product Short Description Length: Must be approximately ${settings.product_short_limit} words.`;
  }
  if (settings.collection_description_prompt) {
    customPromptInstructions += `\n- Collection Description Custom Instructions: ${settings.collection_description_prompt}`;
  }
  if (settings.collection_description_limit) {
    customPromptInstructions += `\n- Collection Description Length: Must be approximately ${settings.collection_description_limit} words.`;
  }

  return `You are an expert SEO copywriter and marketing specialist for the brand "${brandName}".
${brandInfo}
Store Type: ${settings.store_type || settings.product_types || 'General'} store.${audienceInstruction}${typesInstruction}
Target Market: ${settings.target_market || 'Pakistan'}.
Tone of Voice: ${settings.tone || 'Professional'}.
Target Language: Write content in ${settings.language || 'English'}.
${settings.custom_instructions ? `Special Brand Instructions: ${settings.custom_instructions}` : ''}
${templateGuides}
${customPromptInstructions ? `SPECIFIC WRITING PARAMETERS:${customPromptInstructions}\n` : ''}
STRICT SEO & COPYWRITING INSTRUCTIONS:
1. The Primary Focus Keyword MUST appear in the first sentence of the meta description and long description.
2. The long description MUST be formatted in rich, informative, engaging markdown-like HTML (using <h2>, <p>, <ul>, <li> tags). Do not include <html>, <head>, or <body> tags. Adhere to any length constraints specified above (default to 1000+ words for product descriptions and 150+ words for category descriptions if no limit is set).
3. CRITICAL: NEVER output raw URLs, website addresses (e.g. no "https://...", "www...."), or markdown/HTML hyperlinks in the long_description or meta_description. Focus purely on fabric composition, craftsmanship, styling suggestions, size/fit reassurance, and brand quality.
4. FAQ Schema MUST contain 3-5 relevant questions and answers providing structured information about sizing, materials, delivery, and exchange, utilizing the brand contact and address details if relevant.
5. CRITICAL: You MUST ALWAYS use the EXACT Brand Name provided above ("${brandName}"). NEVER use a placeholder, a previous store name, or any other brand name anywhere in the output.
6. MANDATORY PRODUCT TITLE FORMULA (STRICTLY <= 60 CHARACTERS):
   - Formula: [Gender/Audience] [Product] [Fabric/Material] [Age/Size] – [Season/Benefit]
   - Examples:
     * Boys Fleece Tracksuit 2-12 Years – Winter
     * Girls Cord Set Cotton 1-10 Years – Summer
     * Kids Night Suit Jersey 2-12 Years – COD Pakistan
     * Girls Beige Sweatshirt & Pants Set 2-12y – Winter
   - CRITICAL: NEVER append the brand name to the title or to the product name. The storefront adds the brand automatically (page title template + product page heading), so including it here duplicates it in Google results.
   - CRITICAL LENGTH LIMIT: "seo_title" MUST NEVER exceed 60 characters total so that Google never truncates it on desktop or mobile SERPs.
7. MANDATORY IMAGE ALT TEXT FORMULA:
   - Formula: [Gender] [Color] [Product] [Age Range] Pakistan
   - Examples:
     * Boys Black Fleece Tracksuit 2-12 Years Pakistan
     * Girls Beige Sweatshirt and Pants Set 2-12 Years Pakistan
     * Girls Jet Black Pintuck Flared Trousers 26-34 Size Pakistan
   - CRITICAL: "image_alt" MUST strictly follow this exact pattern.
8. MANDATORY META DESCRIPTION FORMULA (150-160 CHARACTERS):
   - Formula: [Keyword] in Pakistan. [Fabric/Quality]. Sizes [Age/Size]. ✔ Cash on Delivery ✔ Free Delivery ✔ Easy Exchange. Order now from ${brandName}!
   - Must be between 150 and 160 characters.
9. You must output ONLY a valid, parseable JSON object fitting the requested schema. Do not output any thinking tags, markdown wrapper blocks (like \`\`\`json), or conversational text. Return only raw JSON.`;
}

interface SeoEntityData {
  name?: string;
  title?: string;
  description?: string;
  price?: number | string;
  category?: string;
  stock?: number;
  currency?: string;
  slug?: string;
}

/**
 * Builds the user prompt detailing the entity data and requested JSON schema
 */
export function buildSEOPrompt(type: 'product' | 'category' | 'collection' | 'page', data: SeoEntityData, settings?: AISettings): string {
  const basePrompt = `Generate complete, premium SEO and copywriting metadata for this ${type}.`;

  let metaDescInstruction = 'Exactly 150-160 characters. Must contain the primary keyword and end with a compelling call-to-action (CTA).';
  let longDescInstruction = 'A 1000+ words detailed HTML copywriting copy. Break into logical sections with <h2> headers, bullet lists (<ul>, <li>), and paragraphs (<p>).';

  if (settings) {
    if (type === 'product') {
      if (settings.product_short_limit) {
        metaDescInstruction = `Approximately ${settings.product_short_limit} words short description. Must contain the focus keyword.`;
      }
      if (settings.product_short_prompt) {
        metaDescInstruction += ` Style and instruction: ${settings.product_short_prompt}`;
      }
      if (settings.product_description_limit) {
        longDescInstruction = `Approximately ${settings.product_description_limit} words detailed HTML copywriting copy. Break into logical sections with <h2> headers, bullet lists (<ul>, <li>), and paragraphs (<p>).`;
      }
      if (settings.product_description_prompt) {
        longDescInstruction += ` Style and instruction: ${settings.product_description_prompt}`;
      }
    } else if (type === 'category') {
      if (settings.category_description_limit) {
        longDescInstruction = `Approximately ${settings.category_description_limit} words detailed HTML copywriting copy. Break into logical sections with <h2> headers, bullet lists (<ul>, <li>), and paragraphs (<p>).`;
      }
      if (settings.category_description_prompt) {
        longDescInstruction += ` Style and instruction: ${settings.category_description_prompt}`;
      }
    } else if (type === 'collection') {
      if (settings.collection_description_limit) {
        longDescInstruction = `Approximately ${settings.collection_description_limit} words detailed HTML copywriting copy. Break into logical sections with <h2> headers, bullet lists (<ul>, <li>), and paragraphs (<p>).`;
      }
      if (settings.collection_description_prompt) {
        longDescInstruction += ` Style and instruction: ${settings.collection_description_prompt}`;
      }
    }
  }

  let contextInfo = '';
  if (type === 'product') {
    contextInfo = `
Product Details:
- Name: ${data.name}
- Original Description: ${data.description || 'Not provided'}
- Price: PKR ${data.price}
- Category: ${data.category || 'General'}
- Status: ${(data.stock ?? 0) > 0 ? 'In Stock' : 'Out of Stock'}
`;
  } else if (type === 'category') {
    contextInfo = `
Category Details:
- Name: ${data.name}
- Original Description: ${data.description || 'Not provided'}
`;
  } else if (type === 'collection') {
    contextInfo = `
Collection Details:
- Name: ${data.name}
- Original Description: ${data.description || 'Not provided'}
`;
  } else {
    contextInfo = `
Page Details:
- Title: ${data.title}
- Original Content: ${data.description || 'Not provided'}
`;
  }

  const brandSuffix = settings?.brand_name ? ` | ${settings.brand_name}` : '';

  return `${basePrompt}
${contextInfo}

Return ONLY a JSON object formatted exactly as below (no comments, no wrapper formatting):
{
  "seo_title": "STRICTLY <= 60 characters following formula: [Gender] [Product] [Fabric] [Age] – [Season]${brandSuffix}. Example: Boys Fleece Tracksuit 2-12 Years – Winter${brandSuffix}",
  "meta_description": "${metaDescInstruction}",
  "focus_keyword": "The single primary keyword phrase chosen for this item.",
  "secondary_keywords": "5 relevant secondary keywords, comma-separated.",
  "lsi_tags": "12 comma-separated LSI (Latent Semantic Indexing) keyword tags.",
  "og_title": "Open Graph title (under 60 chars) matching seo_title.",
  "og_description": "Open Graph description (150-200 chars) for social cards.",
  "twitter_title": "Twitter card title (under 60 chars).",
  "twitter_description": "Twitter card description (under 160 chars).",
  "image_alt": "STRICTLY follow formula: [Gender] [Color] [Product] [Age Range] Pakistan. Example: Girls Beige Sweatshirt and Pants Set 2-12 Years Pakistan",
  "long_description": "${longDescInstruction}",
  "faq_schema": [
    {
      "q": "Question related to materials, delivery, or sizing?",
      "a": "Detailed answers matching brand guidelines."
    }
  ],
  "pinterest_description": "Rich Pin description including sizing tags and keywords."
}`;
}
