-- Synthetic disposable PostgreSQL schema only; never connected to school production data.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;

CREATE TABLE public.school_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL
);

CREATE TABLE public.teachers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE,
  role text,
  permissions jsonb,
  pin_hash text,
  pin_salt text,
  must_change_pin boolean
);

CREATE TABLE public.app_sessions (
  token_hash text PRIMARY KEY,
  principal_type text NOT NULL,
  principal_name text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.student_affairs_sessions (
  token_hash text PRIMARY KEY,
  principal_type text NOT NULL,
  principal_name text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  app_session_hash text
);
