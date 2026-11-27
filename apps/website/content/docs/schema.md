---
title: Schema & Tables
description: How @stripe/sync-engine projects Stripe OpenAPI schemas into PostgreSQL tables.
---

# Schema & Tables

`@stripe/sync-engine` derives table schemas directly from Stripe's OpenAPI specification and creates them in Postgres automatically. By default, `sync` writes to the `public` schema (override with `--postgres-schema stripe`). `supabase install` writes to the `stripe` schema.

## Table layout

Each synced Stripe resource (such as `customer`, `invoice` etc) gets its own table. Every row stores the raw payload in `_raw_data` alongside stored generated columns:

```sql
CREATE TABLE "stripe"."customer" (
  "_raw_data"   jsonb NOT NULL,
  "_synced_at"  timestamptz NOT NULL DEFAULT now(),
  "_updated_at" timestamptz NOT NULL DEFAULT now(),
  "id"          text GENERATED ALWAYS AS ((_raw_data->>'id')::text) STORED,
  "_account_id" text GENERATED ALWAYS AS ((_raw_data->>'_account_id')::text) STORED,
  "email"       text GENERATED ALWAYS AS ((_raw_data->>'email')::text) STORED,
  "name"        text GENERATED ALWAYS AS ((_raw_data->>'name')::text) STORED,
  "created"     bigint GENERATED ALWAYS AS ((NULLIF(_raw_data->>'created', ''))::bigint) STORED,
  "delinquent"  boolean GENERATED ALWAYS AS ((NULLIF(_raw_data->>'delinquent', ''))::boolean) STORED,
  "metadata"    jsonb GENERATED ALWAYS AS ((_raw_data->'metadata')::jsonb) STORED,
  PRIMARY KEY ("id", "_account_id")
);
```

### System columns

| Column | Type | Description |
| --- | --- | --- |
| `_raw_data` | `jsonb` | Full JSON object returned by the Stripe API |
| `_synced_at` | `timestamptz` | Timestamp when Postgres wrote the row |
| `_updated_at` | `timestamptz` | Source event/object timestamp used for out-of-order protection |
| `_account_id` | `text` | Stripe account ID (part of the composite primary key `("id", "_account_id")`) |

## Type mapping

| JSON Schema type | Postgres type |
| --- | --- |
| `string` | `text` |
| `boolean` | `boolean` |
| `integer` | `bigint` |
| `number` | `numeric` |
| `object` | `jsonb` |
| `array` | `jsonb` |

### Expandable references

Fields marked `x-expandable-reference` in Stripe's OpenAPI spec (such as `invoice.customer`) project to `text` and extract the string ID whether the field is expanded or not:

```sql
CASE
  WHEN jsonb_typeof(_raw_data->'customer') = 'object' AND _raw_data->'customer' ? 'id'
    THEN (_raw_data->'customer'->>'id')
  ELSE (_raw_data->>'customer')
END
```

## Upserts, deletes, and schema evolution

- **Timestamp-protected upserts**: upserts compare `_updated_at` so stale out-of-order events do not overwrite newer rows.
- **Hard deletes**: `.deleted` events (`customer.deleted`, `product.deleted`, `price.deleted`, `plan.deleted`, `invoice.deleted`, `coupon.deleted`, `customer.tax_id.deleted`, or objects with `deleted: true`) hard-delete the matching row by primary key.
- **Additive evolution**: new fields in newer Stripe API versions are added via `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` without dropping existing data.
- **Enum `CHECK` constraints**: fields with fixed enum lists (including `_account_id`) receive `chk_<table>_<column>` constraints.

## Example queries

### Active subscriptions with customer emails

```sql
SELECT
  c.email,
  s.id AS subscription_id,
  s.status,
  to_timestamp(s.created) AS created_at
FROM stripe.subscription s
JOIN stripe.customer c
  ON c.id = s.customer AND c._account_id = s._account_id
WHERE s.status = 'active'
ORDER BY s.created DESC;
```

### Paid invoice revenue by currency (last 30 days)

```sql
SELECT
  currency,
  count(*) AS paid_invoices,
  sum(amount_paid) / 100.0 AS revenue
FROM stripe.invoice
WHERE status = 'paid'
  AND to_timestamp(created) >= now() - interval '30 days'
GROUP BY currency
ORDER BY revenue DESC;
```
