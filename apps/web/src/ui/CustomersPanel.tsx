import { useState, type FormEvent, type ReactNode } from "react";
import { DEAL_STAGES, RECORD_NAME_MAX } from "@office/shared";
import { useRecords } from "../api/records.js";

function messageOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "Something went wrong. Please try again.";
}

/** One step of the setup checklist: done steps are ticked and stay listed. */
function Step({ done, title, children }: { done: boolean; title: string; children?: ReactNode }) {
  return (
    <li className="pan-item" aria-label={`${title}${done ? ", done" : ""}`}>
      <p className="pan-item-title">
        <span aria-hidden="true">{done ? "✓ " : "○ "}</span>
        {title}
      </p>
      {!done && children}
    </li>
  );
}

function AddCustomerForm() {
  const addAccount = useRecords((s) => s.addAccount);
  const [name, setName] = useState("");
  const [stage, setStage] = useState<string>(DEAL_STAGES[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await addAccount({ name: name.trim(), dealStage: stage });
      setName("");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="pan-chat-form" aria-label="Add a customer" onSubmit={(e) => void submit(e)}>
      <input
        required
        aria-label="Customer name"
        placeholder="Customer name"
        maxLength={RECORD_NAME_MAX}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <select aria-label="Deal stage" value={stage} onChange={(e) => setStage(e.target.value)}>
        {DEAL_STAGES.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
      <button type="submit" className="pan-btn pan-btn-primary" disabled={busy || !name.trim()}>
        Add
      </button>
      {error && <p className="pan-error" role="alert">{error}</p>}
    </form>
  );
}

function AddProjectForm() {
  const accounts = useRecords((s) => s.accounts);
  const addProject = useRecords((s) => s.addProject);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Default to the newest-looking choice: the only customer, or the first by name.
  const accountId = picked || accounts[0]?.id || "";

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await addProject({ name: name.trim(), accountId });
      setName("");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  if (accounts.length === 0) {
    return <p className="pan-sub">Add a customer first; every project belongs to one.</p>;
  }
  return (
    <form className="pan-chat-form" aria-label="Add a project" onSubmit={(e) => void submit(e)}>
      <input
        required
        aria-label="Project name"
        placeholder="Project name"
        maxLength={RECORD_NAME_MAX}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <select aria-label="For customer" value={accountId} onChange={(e) => setPicked(e.target.value)}>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
      <button type="submit" className="pan-btn pan-btn-primary" disabled={busy || !name.trim() || !accountId}>
        Add
      </button>
      {error && <p className="pan-error" role="alert">{error}</p>}
    </form>
  );
}

/**
 * Customers and projects (user-flow step 3). A new organisation's office is empty, so while it
 * has no project this panel leads with a setup checklist: a customer, a project, a teammate
 * (verified-account builds) and a first meeting. Afterwards it lists the records with the same
 * two forms for adding more.
 */
export default function CustomersPanel({ onInvite }: { onInvite?: () => void }) {
  const loaded = useRecords((s) => s.loaded);
  const accounts = useRecords((s) => s.accounts);
  const projects = useRecords((s) => s.projects);

  if (!loaded) return <p className="pan-sub">Loading…</p>;

  if (projects.length === 0) {
    return (
      <section aria-label="Set up your office">
        <p className="pan-sub">
          Your office is empty. Meetings update customers and projects, so start with one of each.
        </p>
        <ol className="pan-list">
          <Step done={accounts.length > 0} title="Add your first customer">
            <AddCustomerForm />
          </Step>
          <Step done={false} title="Add a project for them">
            <AddProjectForm />
          </Step>
          {onInvite && (
            <Step done={false} title="Invite a teammate">
              <button type="button" className="pan-btn" onClick={onInvite}>
                Open the Team tab
              </button>
            </Step>
          )}
          <Step done={false} title="Hold your first meeting">
            <p className="pan-sub">
              Walk into a meeting room and process a meeting. Its proposed updates appear under
              Approvals for a person to accept.
            </p>
          </Step>
        </ol>
      </section>
    );
  }

  return (
    <section aria-label="Customers and projects">
      <ul className="pan-list">
        {accounts.map((a) => (
          <li key={a.id} className="pan-item">
            <p className="pan-item-title">{a.name}</p>
            <p className="pan-sub">{a.dealStage}</p>
            <ul>
              {projects
                .filter((p) => p.accountId === a.id)
                .map((p) => (
                  <li key={p.id} className="pan-sub">
                    {p.name}
                  </li>
                ))}
            </ul>
          </li>
        ))}
      </ul>
      <h3 className="pan-item-title">Add a customer</h3>
      <AddCustomerForm />
      <h3 className="pan-item-title">Add a project</h3>
      <AddProjectForm />
    </section>
  );
}
