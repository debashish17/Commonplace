import { create } from "zustand";
import { DEMO_PROJECT } from "@office/shared";
import type {
  Account,
  AccountStatus,
  CreateAccountRequest,
  CreateProjectRequest,
  Meeting,
  MyDay,
  Project,
  ProjectStatus,
  ProposedChange,
  RecordKind,
} from "@office/shared";
import { api } from "./index.js";

interface RecordsState {
  /** False until the first `load` finishes, so empty lists can be told apart from loading. */
  loaded: boolean;
  /** The workspace's customers and projects, by name. */
  accounts: Account[];
  projects: Project[];
  myDay: MyDay | null;
  pending: ProposedChange[];
  project: ProjectStatus | null;
  account: AccountStatus | null;
  /** The meeting behind the current pending list, or null when nothing is pending. */
  meeting: Meeting | null;
  load(): Promise<void>;
  refetch(kinds: RecordKind[]): Promise<void>;
  addAccount(input: CreateAccountRequest): Promise<Account>;
  addProject(input: CreateProjectRequest): Promise<Project>;
}

/**
 * Which project and customer the wall displays show: the demo project when the workspace has
 * it, otherwise the first project by name and its customer; with no project, the first
 * customer; with neither, nothing (the office then offers its setup checklist).
 */
export function focusOf(accounts: Account[], projects: Project[]): { project: Project | null; account: Account | null } {
  const project = projects.find((p) => p.id === DEMO_PROJECT.id) ?? projects[0] ?? null;
  const account = (project && accounts.find((a) => a.id === project.accountId)) ?? accounts[0] ?? null;
  return { project, account };
}

/** A customer or project name for an id the office knows, for approval cards and receipts. */
export function recordName(id: string): string | undefined {
  const { accounts, projects } = useRecords.getState();
  return accounts.find((a) => a.id === id)?.name ?? projects.find((p) => p.id === id)?.name;
}

async function statusesFor(accounts: Account[], projects: Project[]) {
  const focus = focusOf(accounts, projects);
  const [project, account] = await Promise.all([
    focus.project ? api.projectStatus(focus.project.id) : null,
    focus.account ? api.accountStatus(focus.account.id) : null,
  ]);
  return { project, account };
}

async function loadMeetingFor(pending: ProposedChange[]): Promise<Meeting | null> {
  if (pending.length === 0) {
    return null;
  }
  try {
    return await api.meeting(pending[0].sourceMeetingId);
  } catch {
    return null;
  }
}

export type RecordsChangedHandler = () => void;

const changedListeners = new Map<RecordKind, Set<RecordsChangedHandler>>();

/**
 * Phase 6: subscribe to `records_changed` for one query kind (ARCHITECTURE.md 12.10). The
 * feature stores (bookings, board, receipts) refetch through this; every kind's listeners
 * run even when this store has nothing of its own to refetch for it. Returns an
 * unsubscribe function. A throwing listener is reported and skipped, never breaking the
 * others.
 */
export function onRecordsChanged(kind: RecordKind, fn: RecordsChangedHandler): () => void {
  let set = changedListeners.get(kind);
  if (!set) {
    set = new Set();
    changedListeners.set(kind, set);
  }
  set.add(fn);
  return () => {
    changedListeners.get(kind)?.delete(fn);
  };
}

function notifyChanged(kinds: RecordKind[]): void {
  for (const kind of kinds) {
    for (const fn of changedListeners.get(kind) ?? []) {
      try {
        fn();
      } catch (err) {
        console.warn(
          `[records] listener for ${kind} failed: ${err instanceof Error ? err.message : err}`,
        );
      }
    }
  }
}

/**
 * What the panels and wall displays show (ARCHITECTURE.md 12.6). The net store calls
 * `refetch` on `records_changed` (P2-B wires that); no query library, the client stack is
 * locked to Zustand.
 */
const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);

/** Bumped on every records update, so a slow reply never overwrites a newer one. */
let recordsSeq = 0;

export const useRecords = create<RecordsState>()((set, get) => {
  /**
   * Shows a customer and project list at once; the wall statuses follow only when the focused
   * project or customer changed (the first project of a new organisation, say).
   */
  async function showRecords(accounts: Account[], projects: Project[]): Promise<void> {
    const seq = ++recordsSeq;
    const was = focusOf(get().accounts, get().projects);
    set({ loaded: true, accounts, projects });
    const now = focusOf(accounts, projects);
    if (was.project?.id === now.project?.id && was.account?.id === now.account?.id) return;
    const statuses = await statusesFor(accounts, projects);
    if (seq === recordsSeq) set(statuses);
  }

  return {
    loaded: false,
    accounts: [],
    projects: [],
    myDay: null,
    pending: [],
    project: null,
    account: null,
    meeting: null,

    load: async () => {
      const [myDay, pending, { accounts, projects }] = await Promise.all([
        api.myDay(),
        api.listPending(),
        api.records(),
      ]);
      const seq = ++recordsSeq;
      const statuses = await statusesFor(accounts, projects);
      const meeting = await loadMeetingFor(pending);
      if (seq !== recordsSeq) {
        // Overtaken: the newer update sets the lists and marks them loaded. Marking them here
        // would read the empty initial lists as a new organisation (its setup checklist opens).
        set({ myDay, pending, meeting });
        return;
      }
      set({ loaded: true, accounts, projects, myDay, pending, ...statuses, meeting });
    },

    refetch: async (kinds) => {
      if (kinds.includes("proposed_changes") || kinds.includes("meetings")) {
        const pending = await api.listPending();
        set({ pending, meeting: await loadMeetingFor(pending) });
      }
      if (kinds.includes("records")) {
        const seq = recordsSeq;
        const { accounts, projects } = await api.records();
        if (seq === recordsSeq) await showRecords(accounts, projects);
      }
      if (kinds.some((k) => k === "tasks" || k === "milestones" || k === "commitments")) {
        const { accounts, projects } = get();
        const [myDay, statuses] = await Promise.all([api.myDay(), statusesFor(accounts, projects)]);
        set({ myDay, ...statuses });
      }
      notifyChanged(kinds);
    },

    // The creator sees the new record at once; everyone in the room, the creator included,
    // then refetches on the server's `records_changed`.
    addAccount: async (input) => {
      const account = await api.createAccount(input);
      const { accounts, projects } = get();
      await showRecords([...accounts.filter((a) => a.id !== account.id), account].sort(byName), projects);
      return account;
    },

    addProject: async (input) => {
      const project = await api.createProject(input);
      const { accounts, projects } = get();
      await showRecords(accounts, [...projects.filter((p) => p.id !== project.id), project].sort(byName));
      return project;
    },
  };
});
