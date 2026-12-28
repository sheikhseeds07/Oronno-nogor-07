-- Add explicit brand ownership to catalog records without changing existing rows.
ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS brand_key text NOT NULL DEFAULT 'agriculture';
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS brand_key text NOT NULL DEFAULT 'agriculture';
ALTER TABLE public.landing_pages
  ADD COLUMN IF NOT EXISTS brand_key text NOT NULL DEFAULT 'agriculture';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'categories_brand_key_check') THEN
    ALTER TABLE public.categories ADD CONSTRAINT categories_brand_key_check
      CHECK (brand_key IN ('agriculture', 'organic_food'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_brand_key_check') THEN
    ALTER TABLE public.products ADD CONSTRAINT products_brand_key_check
      CHECK (brand_key IN ('agriculture', 'organic_food'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'landing_pages_brand_key_check') THEN
    ALTER TABLE public.landing_pages ADD CONSTRAINT landing_pages_brand_key_check
      CHECK (brand_key IN ('agriculture', 'organic_food'));
  END IF;
END $$;

-- Composite keys make it impossible to connect records across brands.
ALTER TABLE public.categories
  ADD CONSTRAINT categories_id_brand_key_unique UNIQUE (id, brand_key);
ALTER TABLE public.products
  ADD CONSTRAINT products_id_brand_key_unique UNIQUE (id, brand_key);

ALTER TABLE public.categories
  ADD CONSTRAINT categories_parent_brand_fkey
  FOREIGN KEY (parent_id, brand_key)
  REFERENCES public.categories (id, brand_key);

ALTER TABLE public.products
  ADD CONSTRAINT products_category_brand_fkey
  FOREIGN KEY (category_id, brand_key)
  REFERENCES public.categories (id, brand_key);

ALTER TABLE public.landing_pages
  ADD CONSTRAINT landing_pages_product_brand_fkey
  FOREIGN KEY (product_id, brand_key)
  REFERENCES public.products (id, brand_key);

CREATE INDEX IF NOT EXISTS categories_brand_order_idx
  ON public.categories (brand_key, display_order, created_at);
CREATE INDEX IF NOT EXISTS products_brand_section_idx
  ON public.products (brand_key, display_section, is_active, sort_order);
CREATE INDEX IF NOT EXISTS landing_pages_brand_published_idx
  ON public.landing_pages (brand_key, is_published, created_at DESC);

-- The current storefront remains Agriculture-only until a separate Organic Food storefront is launched.
CREATE OR REPLACE FUNCTION public.get_home_data_v1()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
WITH root_categories AS MATERIALIZED (
  SELECT c.id, c.slug, c.name, c.image_url, c.display_order, c.created_at
  FROM public.categories c
  WHERE c.brand_key = 'agriculture'
    AND c.parent_id IS NULL
    AND COALESCE(c.is_hidden_from_home, false) = false
  ORDER BY c.display_order, c.created_at
),
home_products AS MATERIALIZED (
  SELECT p.id, p.slug, p.name, p.price, p.sale_price, p.images, p.stock,
         p.is_featured, p.category_id, p.created_at
  FROM public.products p
  WHERE p.brand_key = 'agriculture'
    AND p.is_active = true
    AND p.display_section = 'home'
    AND p.is_popular = true
    AND COALESCE(p.is_offer, false) = false
    AND COALESCE(p.is_archived, false) = false
  ORDER BY p.created_at DESC
  LIMIT 12
)
SELECT jsonb_build_object(
  'banners', COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object('id', b.id, 'title', b.title, 'image_url', b.image_url, 'link_url', b.link_url)
      ORDER BY b.display_order, b.created_at
    )
    FROM public.banners b
    WHERE b.is_active = true AND b.brand_key = 'agriculture'
  ), '[]'::jsonb),
  'categories', COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'image_url', c.image_url)
      ORDER BY c.display_order, c.created_at
    )
    FROM root_categories c
  ), '[]'::jsonb),
  'subcategories', '[]'::jsonb,
  'products', COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', p.id, 'slug', p.slug, 'name', p.name, 'price', p.price,
        'sale_price', p.sale_price, 'images', to_jsonb(p.images), 'stock', p.stock,
        'is_featured', p.is_featured, 'category_id', p.category_id
      )
      ORDER BY p.created_at DESC
    )
    FROM home_products p
  ), '[]'::jsonb)
);
$function$;
