-- Undo 41_vehicle_web_hidden.sql — hidden cars show on the website again; the column is kept (drop it by hand:
--   alter table public.vehicles drop column web_hidden;)
-- Cars set to "Service" / "Not available" stay so: set them to Available or Maintenance on the Vehicles page.
drop view if exists public.catalog_vehicles;
create or replace view public.wedding_vehicles as
select v.id, v.brand, v.model, v.year,
       -- the decorated cut-out uploaded for weddings, else the car's own cut-out
       coalesce(nullif(v.wedding_details->>'cutout', ''), v.image_url) as image_url,
       v.hero_image_url, v.photo_urls,
       v.seats, v.fuel_type, v.transmission, v.web_category as category,
       v.wedding_stage,
       case when v.wedding_details->>'decoration' in ('included', 'extra', 'none')
            then v.wedding_details->>'decoration' end as wedding_decoration,
       nullif(left(trim(coalesce(v.wedding_details->>'highlights', '')), 160), '') as wedding_highlights,
       case when v.wedding_details->>'showPrice' = 'true' and v.wedding_details->>'packagePrice' ~ '^\d{1,9}(\.\d+)?$'
            then (v.wedding_details->>'packagePrice')::numeric end as wedding_price,
       case when v.wedding_details->>'showPrice' = 'true' and v.wedding_details->>'hours' ~ '^\d{1,3}(\.\d+)?$'
            then (v.wedding_details->>'hours')::numeric end as wedding_hours,
       case when jsonb_typeof(v.wedding_details->'photos') = 'array'
            then array(select jsonb_array_elements_text(v.wedding_details->'photos'))
            else '{}'::text[] end as wedding_photos
from public.vehicles v
where v.web_wedding;

create or replace view public.website_vehicles as
select
  id,
  brand,
  model,
  year,
  coalesce(web_price, daily_rent) as price,
  image_url,
  seats,
  fuel_type,
  transmission,
  web_category as category,
  web_badge    as badge,
  web_location as location,
  coalesce(web_order, 9999) as sort_order,
  hero_image_url,
  photo_urls,
  (select count(*) from bookings b where b.vehicle_id = vehicles.id and b.status = 'Completed')::int as completed_hires,
  mileage,
  fuel_efficiency,
  tank_capacity,
  (select round(avg(r.rating), 1) from vehicle_reviews r where r.vehicle_id = vehicles.id and r.published) as rating,
  (select count(*) from vehicle_reviews r where r.vehicle_id = vehicles.id and r.published)::int as review_count
from public.vehicles
where web_featured = true and not wedding_only;

create or replace view public.popular_vehicles as
select
  v.id,
  v.brand,
  v.model,
  v.year,
  coalesce(v.web_price, v.daily_rent) as price,
  v.image_url,
  v.seats,
  v.fuel_type,
  v.transmission,
  v.web_category as category,
  v.web_badge    as badge,
  v.web_location as location,
  v.hero_image_url,
  v.photo_urls,
  h.completed_hires,
  row_number() over (
    order by h.completed_hires desc, v.web_featured desc, (v.image_url is not null) desc, v.created_at desc
  )::int as hire_rank,
  v.mileage,
  v.fuel_efficiency,
  v.tank_capacity,
  (select round(avg(r.rating), 1) from vehicle_reviews r where r.vehicle_id = v.id and r.published) as rating,
  (select count(*) from vehicle_reviews r where r.vehicle_id = v.id and r.published)::int as review_count
from public.vehicles v
join (
  select v2.id, (count(b.id) filter (where b.status = 'Completed'))::int as completed_hires
  from public.vehicles v2
  left join bookings b on b.vehicle_id = v2.id
  group by v2.id
) h on h.id = v.id
where not v.wedding_only
order by hire_rank
limit 10;

create or replace view public.catalog_vehicles as
select
  v.id,
  v.brand,
  v.model,
  v.year,
  coalesce(v.web_price, v.daily_rent) as price,
  v.image_url,
  v.seats,
  v.fuel_type,
  v.transmission,
  v.web_category as category,
  v.web_badge    as badge,
  v.web_location as location,
  v.hero_image_url,
  v.photo_urls,
  (select count(*) from bookings b where b.vehicle_id = v.id and b.status = 'Completed')::int as completed_hires,
  (v.status = 'Available') as available,
  v.web_featured as featured,
  v.mileage,
  v.fuel_efficiency,
  v.tank_capacity,
  (select round(avg(r.rating), 1) from vehicle_reviews r where r.vehicle_id = v.id and r.published) as rating,
  (select count(*) from vehicle_reviews r where r.vehicle_id = v.id and r.published)::int as review_count
from public.vehicles v
where not v.wedding_only;

revoke all on public.wedding_vehicles from public;
grant select on public.wedding_vehicles, public.website_vehicles, public.popular_vehicles, public.catalog_vehicles to anon, authenticated;
notify pgrst, 'reload schema';
