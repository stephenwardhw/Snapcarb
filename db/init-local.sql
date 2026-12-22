-- SnapCarb Local PostgreSQL Initialization Script
-- Run as a PostgreSQL superuser (e.g., psql -U postgres -f db/init-local.sql)
-- Then configure .env and run: npm run db:push

-- 1. Create application role and database (customize password before production use):
-- CREATE USER snapcarb WITH PASSWORD 'change_me_strong_password';
-- CREATE DATABASE snapcarb OWNER snapcarb;
-- \c snapcarb

CREATE TABLE IF NOT EXISTS "users" (
  "id" serial PRIMARY KEY NOT NULL,
  "uid" text NOT NULL UNIQUE,
  "email" text NOT NULL,
  "display_name" text NOT NULL,
  "password_hash" text,
  "role" text DEFAULT 'user' NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "last_active_at" timestamp DEFAULT now(),
  "created_at" timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "user_sessions" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token_hash" text NOT NULL UNIQUE,
  "ip_address" text DEFAULT '' NOT NULL,
  "user_agent" text DEFAULT '' NOT NULL,
  "expires_at" timestamp NOT NULL,
  "created_at" timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "macro_goals" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL UNIQUE REFERENCES "users"("id") ON DELETE CASCADE,
  "diet_mode" text DEFAULT 'keto' NOT NULL,
  "goal_strategy" text DEFAULT 'carb_control' NOT NULL,
  "net_carbs_goal" double precision DEFAULT 25 NOT NULL,
  "protein_goal" double precision DEFAULT 110 NOT NULL,
  "fat_goal" double precision DEFAULT 130 NOT NULL,
  "calories_goal" double precision DEFAULT 1750 NOT NULL,
  "fiber_goal" double precision DEFAULT 25 NOT NULL,
  "sex" text,
  "age" integer,
  "height_cm" double precision,
  "weight_unit" text DEFAULT 'lbs' NOT NULL,
  "target_weight_kg" double precision,
  "activity_level" text DEFAULT 'moderate' NOT NULL,
  "weight_goal_pace" text DEFAULT 'lose' NOT NULL,
  "updated_at" timestamp DEFAULT now()
);

ALTER TABLE "macro_goals" ADD COLUMN IF NOT EXISTS "goal_strategy" text DEFAULT 'carb_control' NOT NULL;
ALTER TABLE "macro_goals" ADD COLUMN IF NOT EXISTS "sex" text;
ALTER TABLE "macro_goals" ADD COLUMN IF NOT EXISTS "age" integer;
ALTER TABLE "macro_goals" ADD COLUMN IF NOT EXISTS "height_cm" double precision;
ALTER TABLE "macro_goals" ADD COLUMN IF NOT EXISTS "weight_unit" text DEFAULT 'lbs' NOT NULL;
ALTER TABLE "macro_goals" ADD COLUMN IF NOT EXISTS "target_weight_kg" double precision;
ALTER TABLE "macro_goals" ADD COLUMN IF NOT EXISTS "activity_level" text DEFAULT 'moderate' NOT NULL;
ALTER TABLE "macro_goals" ADD COLUMN IF NOT EXISTS "weight_goal_pace" text DEFAULT 'lose' NOT NULL;

CREATE TABLE IF NOT EXISTS "ingredients" (
  "id" serial PRIMARY KEY NOT NULL,
  "created_by_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "name" text NOT NULL,
  "category" text DEFAULT 'Protein' NOT NULL,
  "default_unit" text DEFAULT 'g' NOT NULL,
  "grams_per_unit" double precision DEFAULT 1 NOT NULL,
  "serving_label" text DEFAULT '100 g' NOT NULL,
  "barcode" text,
  "calories_per_100g" double precision NOT NULL,
  "protein_per_100g" double precision NOT NULL,
  "fat_per_100g" double precision NOT NULL,
  "total_carbs_per_100g" double precision NOT NULL,
  "fiber_per_100g" double precision DEFAULT 0 NOT NULL,
  "is_global" boolean DEFAULT false NOT NULL,
  "is_shared" boolean DEFAULT true NOT NULL,
  "created_at" timestamp DEFAULT now(),
  "updated_at" timestamp DEFAULT now()
);

ALTER TABLE "ingredients" ADD COLUMN IF NOT EXISTS "serving_label" text DEFAULT '100 g' NOT NULL;
ALTER TABLE "ingredients" ADD COLUMN IF NOT EXISTS "barcode" text;
ALTER TABLE "ingredients" ADD COLUMN IF NOT EXISTS "is_shared" boolean DEFAULT true NOT NULL;
ALTER TABLE "ingredients" ADD COLUMN IF NOT EXISTS "updated_at" timestamp DEFAULT now();

CREATE TABLE IF NOT EXISTS "user_ingredient_favorites" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "ingredient_id" integer NOT NULL REFERENCES "ingredients"("id") ON DELETE CASCADE,
  "created_at" timestamp DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "user_ing_fav_unique_idx"
  ON "user_ingredient_favorites" ("user_id", "ingredient_id");

CREATE TABLE IF NOT EXISTS "meals" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "category" text DEFAULT 'Lunch' NOT NULL,
  "servings" double precision DEFAULT 1 NOT NULL,
  "is_shared" boolean DEFAULT false NOT NULL,
  "is_featured" boolean DEFAULT false NOT NULL,
  "share_code" text NOT NULL UNIQUE,
  "image_path" text,
  "total_calories" double precision DEFAULT 0 NOT NULL,
  "total_protein" double precision DEFAULT 0 NOT NULL,
  "total_fat" double precision DEFAULT 0 NOT NULL,
  "total_carbs" double precision DEFAULT 0 NOT NULL,
  "total_fiber" double precision DEFAULT 0 NOT NULL,
  "total_net_carbs" double precision DEFAULT 0 NOT NULL,
  "clone_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now(),
  "updated_at" timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "meal_ingredients" (
  "id" serial PRIMARY KEY NOT NULL,
  "meal_id" integer NOT NULL REFERENCES "meals"("id") ON DELETE CASCADE,
  "ingredient_id" integer NOT NULL REFERENCES "ingredients"("id") ON DELETE RESTRICT,
  "quantity" double precision NOT NULL,
  "unit" text DEFAULT 'g' NOT NULL,
  "grams" double precision NOT NULL
);

CREATE TABLE IF NOT EXISTS "daily_logs" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "log_date" text NOT NULL,
  "meal_slot" text DEFAULT 'Lunch' NOT NULL,
  "meal_id" integer REFERENCES "meals"("id") ON DELETE SET NULL,
  "ingredient_id" integer REFERENCES "ingredients"("id") ON DELETE SET NULL,
  "entry_name" text NOT NULL,
  "servings" double precision DEFAULT 1 NOT NULL,
  "calories" double precision NOT NULL,
  "protein" double precision NOT NULL,
  "fat" double precision NOT NULL,
  "total_carbs" double precision NOT NULL,
  "fiber" double precision NOT NULL,
  "net_carbs" double precision NOT NULL,
  "notes" text DEFAULT '' NOT NULL,
  "created_at" timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "quick_items" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "serving_note" text DEFAULT '1 serving' NOT NULL,
  "calories" double precision DEFAULT 0 NOT NULL,
  "protein" double precision DEFAULT 0 NOT NULL,
  "fat" double precision DEFAULT 0 NOT NULL,
  "total_carbs" double precision DEFAULT 0 NOT NULL,
  "fiber" double precision DEFAULT 0 NOT NULL,
  "net_carbs" double precision DEFAULT 0 NOT NULL,
  "is_shared" boolean DEFAULT false NOT NULL,
  "share_code" text UNIQUE,
  "clone_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now(),
  "updated_at" timestamp DEFAULT now()
);

ALTER TABLE "quick_items" ADD COLUMN IF NOT EXISTS "is_shared" boolean DEFAULT false NOT NULL;
ALTER TABLE "quick_items" ADD COLUMN IF NOT EXISTS "share_code" text;
ALTER TABLE "quick_items" ADD COLUMN IF NOT EXISTS "clone_count" integer DEFAULT 0 NOT NULL;

-- Idempotent migration: copy legacy quick_items into unified shared ingredients + favorites
DO $$
DECLARE
  qi record;
  new_ing_id integer;
BEGIN
  FOR qi IN SELECT * FROM "quick_items" LOOP
    SELECT id INTO new_ing_id
    FROM "ingredients"
    WHERE lower(name) = lower(qi.name)
      AND COALESCE(created_by_user_id, -1) = qi.user_id
    LIMIT 1;

    IF new_ing_id IS NULL THEN
      INSERT INTO "ingredients" (
        created_by_user_id, name, category, default_unit, grams_per_unit,
        serving_label, calories_per_100g, protein_per_100g, fat_per_100g,
        total_carbs_per_100g, fiber_per_100g, is_global, is_shared
      ) VALUES (
        qi.user_id, qi.name, 'Packaged / Quick', 'serving', 100,
        COALESCE(NULLIF(qi.serving_note, ''), '1 serving'),
        qi.calories, qi.protein, qi.fat, qi.total_carbs, qi.fiber, false, true
      )
      RETURNING id INTO new_ing_id;
    END IF;

    INSERT INTO "user_ingredient_favorites" (user_id, ingredient_id)
    VALUES (qi.user_id, new_ing_id)
    ON CONFLICT (user_id, ingredient_id) DO NOTHING;
  END LOOP;
END
$$;

CREATE TABLE IF NOT EXISTS "weight_logs" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "log_date" text NOT NULL,
  "weight_kg" double precision NOT NULL,
  "bmi" double precision,
  "notes" text DEFAULT '' NOT NULL,
  "created_at" timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "password_reset_tokens" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token_hash" text NOT NULL UNIQUE,
  "created_by" text DEFAULT 'self' NOT NULL,
  "expires_at" timestamp NOT NULL,
  "used_at" timestamp,
  "created_at" timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "system_settings" (
  "id" serial PRIMARY KEY NOT NULL,
  "key" text NOT NULL UNIQUE,
  "value_json" text NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id" serial PRIMARY KEY NOT NULL,
  "level" text DEFAULT 'INFO' NOT NULL,
  "category" text NOT NULL,
  "actor_email" text DEFAULT 'anonymous' NOT NULL,
  "ip_address" text DEFAULT '' NOT NULL,
  "message" text NOT NULL,
  "created_at" timestamp DEFAULT now()
);

-- Grant schema, table, and sequence privileges to the application role (snapcarb).
-- If your .env uses a different SQL_USER, replace 'snapcarb' below or run: npm run db:grant
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'snapcarb') THEN
    GRANT USAGE, CREATE ON SCHEMA public TO snapcarb;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO snapcarb;
    GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO snapcarb;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO snapcarb;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO snapcarb;
  END IF;
END
$$;

