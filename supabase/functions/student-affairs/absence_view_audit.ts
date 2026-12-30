/** One authenticated RPC; repeated views are a normal successful no-op. */
export async function recordAbsenceReportViewOnce(db: any, event: {
  session_hash: string; actor_type: string; actor_name: string; metadata: Record<string, unknown>;
}): Promise<{ error: any }> {
  const { data, error } = await db.rpc("record_absence_report_view_once", {
    p_session_hash: event.session_hash,
    p_actor_type: event.actor_type,
    p_actor_name: event.actor_name,
    p_metadata: event.metadata,
  });
  if (error) return { error };
  if (typeof data !== "boolean") return { error: new Error("Invalid absence audit RPC response") };
  return { error: null };
}
