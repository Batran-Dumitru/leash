// leash: a parent agent hands one task to a child agent that can reach one secret, for a limited time.
// When the task is done the leash is cut, and 1Claw revokes the child's token on the spot.
import { createClient, type OneclawResponse } from "@1claw/sdk";

export const API = process.env.ONECLAW_BASE_URL || "https://api.1claw.co";
export const PARENT = "report-bot";
export const TASK = "reports/q4"; // the one secret the child's task needs
export const OTHER = "reports/q3"; // what the parent can read, and the child must not
export const SECRETS: Record<string, string> = {
  [TASK]: "Q4 report (dummy text, not real data)",
  [OTHER]: "Q3 report (dummy text, not real data)",
};

export type Client = ReturnType<typeof createClient>;
export const human = (apiKey: string): Client => createClient({ baseUrl: API, apiKey });
type Log = (line: string) => void;

export function must<T>(label: string, res: OneclawResponse<T>): T {
  if (res.error) {
    const hint = res.meta?.status === 402 ? " (quota or payment: stop, do not retry)" : "";
    throw new Error(`${label} failed (${res.meta?.status})${hint}: ${res.error.detail ?? res.error.message}`);
  }
  return res.data as T;
}

/** Idempotent: dummy reports, and the parent agent with read on reports/**. Returns the parent's key only when it is new. */
export async function setup(h: Client, vaultId: string, log: Log = console.log): Promise<{ parentId: string; parentKey?: string }> {
  const have = must("list reports/", await h.secrets.list(vaultId, "reports/")).secrets.map((s) => s.path);
  for (const [path, value] of Object.entries(SECRETS)) {
    if (have.includes(path)) continue;
    must(`store ${path}`, await h.secrets.set(vaultId, path, value, { type: "note" }));
    log(`stored ${path}`);
  }
  const existing = must("list agents", await h.agents.list()).agents.find((a) => a.name === PARENT && a.agent_type !== "child");
  if (existing) {
    log(`parent ${PARENT} already exists (${existing.id})`);
    return { parentId: existing.id };
  }
  const made = must("create parent", await h.agents.create({ name: PARENT, description: "leash: hands out short-lived child agents", vault_ids: [vaultId], token_ttl_seconds: 300 } as never));
  must("grant parent reports/**", await h.access.grantAgent(vaultId, made.agent.id, ["read"], { secretPathPattern: "reports/**" }));
  log(`parent ${PARENT} created (${made.agent.id}) with read on reports/**`);
  return { parentId: made.agent.id, parentKey: made.api_key };
}

export type Child = { id: string; name: string; key: string; expiresAt: string };

/**
 * A child of the parent. Children do NOT inherit the parent's policies (checked live), so the
 * child's own single allow on TASK is the whole of its reach: the leash.
 */
export async function spawn(h: Client, parentId: string, vaultId: string, seconds: number, now = new Date()): Promise<Child> {
  const name = `leash-${now.toISOString().slice(11, 19).replaceAll(":", "")}`;
  const expiresAt = new Date(now.getTime() + seconds * 1000).toISOString().replace(/\.\d+Z$/, "Z");
  const made = must("create child", await h.agents.createChild(parentId, { name, vault_ids: [vaultId], expires_at: expiresAt }));
  if (!made.api_key) throw new Error("1Claw returned no key for the child");
  must(`grant child ${TASK}`, await h.access.grantAgent(vaultId, made.agent.id, ["read"], { secretPathPattern: TASK }));
  return { id: made.agent.id, name, key: made.api_key, expiresAt };
}

type Got = { status: number; detail: string; bytes?: number };

async function body(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

/** The agent side, over plain HTTP so every status is visible. A 402 stops the run. */
export async function login(key: string, fetchFn: typeof fetch = fetch): Promise<Got & { token?: string }> {
  const res = await fetchFn(`${API}/v1/auth/agent-token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ api_key: key }) });
  if (res.status === 402) throw new Error("agent login: HTTP 402 (quota or payment). Stopping, do not retry.");
  const b = await body(res);
  return { status: res.status, detail: String(b.detail ?? b.title ?? ""), token: b.access_token as string | undefined };
}

export async function read(token: string, vaultId: string, path: string, fetchFn: typeof fetch = fetch): Promise<Got> {
  const res = await fetchFn(`${API}/v1/vaults/${vaultId}/secrets/${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 402) throw new Error(`read ${path}: HTTP 402 (quota or payment). Stopping, do not retry.`);
  const b = await body(res);
  // Only the size leaves this function: the value is never printed or returned.
  return res.ok ? { status: res.status, detail: "", bytes: Buffer.byteLength(String(b.value ?? "")) } : { status: res.status, detail: String(b.detail ?? b.title ?? "") };
}

/** Cut the leash: deactivating the child revokes the tokens it already holds. */
export async function cut(h: Client, childId: string): Promise<void> {
  must("deactivate child", await h.agents.update(childId, { is_active: false }));
}

export type LifeRow = { at: string; action: string; by: string; note: string };

/** Everything 1Claw logged about the child (as actor and as resource), oldest first, without duplicates. */
export async function lifeline(h: Client, child: Child, names: Record<string, string>): Promise<LifeRow[]> {
  const [asActor, asResource] = await Promise.all([h.audit.query({ actor_id: child.id, limit: 50 }), h.audit.query({ resource_id: child.id, limit: 50 })]);
  // Live events carry `timestamp` and `metadata`; the SDK types call them `created_at` and `details`. Accept both.
  type Ev = { id: string; action: string; actor_id: string; actor_type: string; timestamp?: string; created_at?: string; metadata?: Record<string, unknown>; details?: Record<string, unknown> };
  const seen = new Map<string, Ev>();
  for (const e of [...must("audit (actor)", asActor).events, ...must("audit (resource)", asResource).events] as unknown as Ev[]) seen.set(e.id, e);
  const at = (e: Ev) => e.timestamp ?? e.created_at ?? "";
  return [...seen.values()]
    .sort((a, b) => at(a).localeCompare(at(b)))
    .map((e) => {
      const meta = e.metadata ?? e.details ?? {};
      return {
        at: at(e).slice(11, 19),
        action: e.action,
        by: e.actor_id === child.id ? child.name : names[e.actor_id] ?? (e.actor_type === "user" ? "you" : e.actor_type),
        note: String(meta.path ?? meta.secret_path ?? ""),
      };
    });
}
