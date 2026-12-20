import { useNet } from "../net/store.js";
import { useMe } from "../office/me.js";

const STATUS_LABEL: Record<string, string> = {
  available: "Available",
  working: "Working",
  on_break: "On a break",
  in_meeting: "In a meeting",
  away: "Away",
};

/**
 * Who is in the office right now, with their status (from the live room). Statuses are set by
 * the top bar (Check in, Take a break, Back to work), so this only shows them.
 */
export default function Presence() {
  const online = useNet((s) => s.status === "online");
  const selfId = useNet((s) => s.selfId);
  const players = useNet((s) => s.players);
  const name = useMe((s) => s.name);
  const mine = (selfId ? players[selfId]?.status : undefined) ?? "available";
  const others = Object.values(players)
    .filter((p) => p.id !== selfId)
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <section className="pan-presence" aria-label="In the office">
      <h3 className="pan-sub">In the office now</h3>
      <ul className="pan-list">
        <li className="pan-person">
          <span className="pan-dot on" aria-hidden="true" />
          <span>
            {name} (you)
            <span className="pan-sub">{STATUS_LABEL[mine]}</span>
          </span>
        </li>
        {others.map((p) => (
          <li key={p.id} className="pan-person">
            <span className="pan-dot on" aria-hidden="true" />
            <span>
              {p.name}
              <span className="pan-sub">{STATUS_LABEL[p.status] ?? p.status}</span>
            </span>
          </li>
        ))}
      </ul>
      {!online && <p className="pan-muted">Offline: start the server to see who else is in.</p>}
    </section>
  );
}
