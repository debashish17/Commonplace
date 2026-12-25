-- Functions added in M5 to M8 run only for signed-in people (as M3 and M4 do): Postgres grants
-- execute to PUBLIC by default, so take it back from PUBLIC and anon, and grant authenticated.
-- Each one also checks the caller's role itself; this is defence in depth.
revoke execute on function
  public.attended(uuid), public.can_see_meeting(uuid), public.can_read_transcript(uuid),
  public.assign_topic(uuid, uuid), public.can_see_brain(uuid, uuid),
  public.edit_brain_line(uuid, text), public.add_brain_line(uuid, text),
  public.propose_ai_change(text, text, uuid, jsonb, text)
from public, anon;
grant execute on function
  public.attended(uuid), public.can_see_meeting(uuid), public.can_read_transcript(uuid),
  public.assign_topic(uuid, uuid), public.can_see_brain(uuid, uuid),
  public.edit_brain_line(uuid, text), public.add_brain_line(uuid, text),
  public.propose_ai_change(text, text, uuid, jsonb, text)
to authenticated;
