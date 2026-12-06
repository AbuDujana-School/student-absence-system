-- Keep per-session deduplication for access/report views, but count every official print action.
-- The print audit is append-only: each completed print-dialog action must remain a separate event.
drop index if exists public.student_affairs_activity_events_session_type_uidx;

create unique index student_affairs_activity_events_session_type_uidx
  on public.student_affairs_activity_events (session_hash, event_type)
  where event_type <> 'formal_warning_print';

comment on column public.student_affairs_activity_events.session_hash is
  'SHA-256 digest identifying the authenticated login session. Access/report events are unique per session and type; official print events are append-only and may repeat within a session.';
