-- Keep a single PostgREST relationship per catalog link. Use trigger guards instead
-- of composite foreign keys so existing embedded selects remain unambiguous.
ALTER TABLE public.categories DROP CONSTRAINT IF EXISTS categories_parent_brand_fkey;
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_category_brand_fkey;
ALTER TABLE public.landing_pages DROP CONSTRAINT IF EXISTS landing_pages_product_brand_fkey;
ALTER TABLE public.categories DROP CONSTRAINT IF EXISTS categories_id_brand_key_unique;
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_id_brand_key_unique;

CREATE OR REPLACE FUNCTION public.enforce_brand_scoped_catalog_links()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  linked_brand text;
BEGIN
  IF TG_TABLE_NAME = 'categories' THEN
    IF NEW.parent_id IS NOT NULL THEN
      SELECT c.brand_key INTO linked_brand
      FROM public.categories c
      WHERE c.id = NEW.parent_id;
      IF linked_brand IS DISTINCT FROM NEW.brand_key THEN
        RAISE EXCEPTION 'A category parent must belong to the same brand'
          USING ERRCODE = '23503';
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'products' THEN
    IF NEW.category_id IS NOT NULL THEN
      SELECT c.brand_key INTO linked_brand
      FROM public.categories c
      WHERE c.id = NEW.category_id;
      IF linked_brand IS DISTINCT FROM NEW.brand_key THEN
        RAISE EXCEPTION 'A product category must belong to the same brand'
          USING ERRCODE = '23503';
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'landing_pages' THEN
    IF NEW.product_id IS NOT NULL THEN
      SELECT p.brand_key INTO linked_brand
      FROM public.products p
      WHERE p.id = NEW.product_id;
      IF linked_brand IS DISTINCT FROM NEW.brand_key THEN
        RAISE EXCEPTION 'A landing page product must belong to the same brand'
          USING ERRCODE = '23503';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS categories_brand_link_guard ON public.categories;
CREATE TRIGGER categories_brand_link_guard
BEFORE INSERT OR UPDATE ON public.categories
FOR EACH ROW EXECUTE FUNCTION public.enforce_brand_scoped_catalog_links();

DROP TRIGGER IF EXISTS products_brand_link_guard ON public.products;
CREATE TRIGGER products_brand_link_guard
BEFORE INSERT OR UPDATE ON public.products
FOR EACH ROW EXECUTE FUNCTION public.enforce_brand_scoped_catalog_links();

DROP TRIGGER IF EXISTS landing_pages_brand_link_guard ON public.landing_pages;
CREATE TRIGGER landing_pages_brand_link_guard
BEFORE INSERT OR UPDATE ON public.landing_pages
FOR EACH ROW EXECUTE FUNCTION public.enforce_brand_scoped_catalog_links();

REVOKE ALL ON FUNCTION public.enforce_brand_scoped_catalog_links() FROM PUBLIC, anon, authenticated;
