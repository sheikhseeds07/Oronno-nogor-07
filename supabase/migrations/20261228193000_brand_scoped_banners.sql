-- Separate banner collections per brand without changing existing Agriculture banners.
-- Existing rows receive the default brand_key='agriculture'.
alter table public.banners
  add column if not exists brand_key text not null default 'agriculture';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'banners_brand_key_check'
      and conrelid = 'public.banners'::regclass
  ) then
    alter table public.banners
      add constraint banners_brand_key_check
      check (brand_key in ('agriculture', 'organic_food'));
  end if;
end $$;

create index if not exists banners_brand_active_order_idx
  on public.banners (brand_key, is_active, display_order, created_at);

-- The current live storefront remains on Agriculture banners only.
-- Organic Food banners are stored separately until its storefront is introduced.
create or replace function public.get_home_data_v1()
returns jsonb
language sql
stable
set search_path to ''
as $function$
with root_categories as materialized (
  select c.id,c.slug,c.name,c.image_url,c.display_order,c.created_at
  from public.categories c
  where c.parent_id is null
    and coalesce(c.is_hidden_from_home,false)=false
  order by c.display_order,c.created_at
),
home_products as materialized (
  select p.id,p.slug,p.name,p.price,p.sale_price,p.images,p.stock,p.is_featured,p.category_id,p.created_at
  from public.products p
  where p.is_active=true
    and p.display_section='home'
    and p.is_popular=true
    and coalesce(p.is_offer,false)=false
    and coalesce(p.is_archived,false)=false
  order by p.created_at desc
  limit 12
)
select jsonb_build_object(
  'banners',coalesce((
    select jsonb_agg(jsonb_build_object('id',b.id,'title',b.title,'image_url',b.image_url,'link_url',b.link_url) order by b.display_order,b.created_at)
    from public.banners b where b.is_active=true and b.brand_key='agriculture'
  ),'[]'::jsonb),
  'categories',coalesce((
    select jsonb_agg(jsonb_build_object('id',c.id,'slug',c.slug,'name',c.name,'image_url',c.image_url) order by c.display_order,c.created_at)
    from root_categories c
  ),'[]'::jsonb),
  'subcategories','[]'::jsonb,
  'products',coalesce((
    select jsonb_agg(jsonb_build_object('id',p.id,'slug',p.slug,'name',p.name,'price',p.price,'sale_price',p.sale_price,'images',to_jsonb(p.images),'stock',p.stock,'is_featured',p.is_featured,'category_id',p.category_id) order by p.created_at desc)
    from home_products p
  ),'[]'::jsonb)
);
$function$;

revoke all on function public.get_home_data_v1() from public;
grant execute on function public.get_home_data_v1() to anon, authenticated;
