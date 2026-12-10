-- Supabase Schema for خالد الصالح - ماركت
-- Run in Supabase SQL Editor to enable remote PostgreSQL persistence via REST API

create table if not exists public.store_settings (
  id text primary key default 'default',
  is_open boolean not null default true,
  open_time text not null default '09:00',
  close_time text not null default '23:59',
  auto_schedule_enabled boolean not null default false,
  schedule_country text not null default 'EG',
  schedule_city text not null default 'القاهرة',
  schedule_timezone text not null default 'Africa/Cairo',
  customer_note text not null default '',
  delivery_fee numeric(12,2) not null default 20,
  transfer_number text not null default '0123456789',
  support_number text not null default '0123456789',
  profit_reset_at timestamptz null,
  admin_pin_hash text null,
  updated_at timestamptz not null default now()
);

create table if not exists public.orders (
  id text primary key,
  order_code text unique not null,
  status text not null default 'pending',
  rejection_reason text not null default '',
  is_archived boolean not null default false,
  is_deleted_from_archive boolean not null default false,
  is_paid boolean not null default false,
  customer_name text not null,
  customer_phone text not null,
  delivery_address text not null default '',
  delivery_notes text not null default '',
  payment_method text not null default 'COD',
  sender_wallet_phone text not null default '',
  receipt_image text not null default '',
  items jsonb not null default '[]'::jsonb,
  subtotal numeric(12,2) not null default 0,
  delivery_fee numeric(12,2) not null default 0,
  grand_total numeric(12,2) not null default 0,
  total_profit numeric(12,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz null
);

create index if not exists idx_orders_created_at on public.orders (created_at desc);
create index if not exists idx_orders_status on public.orders (status);
create index if not exists idx_orders_customer_phone on public.orders (customer_phone);

create table if not exists public.daily_deals (
  id text primary key,
  name text not null,
  description text not null default '',
  image_url text not null default '',
  price numeric(12,2) not null,
  original_price numeric(12,2) not null,
  duration_hours numeric(8,2) not null default 24,
  is_archived boolean not null default false,
  archive_reason text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  archived_at timestamptz null,
  updated_at timestamptz not null default now()
);

create index if not exists idx_daily_deals_active on public.daily_deals (is_archived, expires_at);

-- Strict Row-Level Security: revoke anon & authenticated, grant only to service_role
alter table public.store_settings enable row level security;
alter table public.orders enable row level security;
alter table public.daily_deals enable row level security;

revoke all on public.store_settings from anon, authenticated;
revoke all on public.orders from anon, authenticated;
revoke all on public.daily_deals from anon, authenticated;

grant all on public.store_settings to service_role;
grant all on public.orders to service_role;
grant all on public.daily_deals to service_role;
