import { test } from "node:test";
import assert from "node:assert/strict";
import { cut, lifeline, login, read, setup, spawn, OTHER, PARENT, TASK, type Child } from "../src/leash.ts";

const VAULT = "27eac323-9e2c-480c-bf48-230ea4d9cafa";
const ok = (data: unknown) => ({ data, error: null, meta: { status: 200 } });
const err = (status: number) => ({ data: null, error: { message: "error", detail: "nope" }, meta: { status } });

function fakeHuman(over: { secrets?: string[]; parent?: boolean; events?: { actor: unknown[]; resource: unknown[] }; set402?: boolean } = {}) {
  const calls: { name: string; args: unknown[] }[] = [];
  const rec = (name: string, fn: (...a: never[]) => unknown) => async (...args: never[]) => {
    calls.push({ name, args });
    return fn(...args);
  };
  const c = {
    secrets: {
      list: rec("secrets.list", () => ok({ secrets: (over.secrets ?? []).map((path) => ({ path })) })),
      set: rec("secrets.set", () => (over.set402 ? err(402) : ok({ id: "s" }))),
    },
    agents: {
      list: rec("agents.list", () => ok({ agents: over.parent ? [{ id: "p-1", name: PARENT, agent_type: "standard" }] : [] })),
      create: rec("agents.create", () => ok({ agent: { id: "p-1" }, api_key: "parent-key" })),
      createChild: rec("agents.createChild", () => ok({ agent: { id: "c-1" }, api_key: "child-key" })),
      update: rec("agents.update", () => ok({ id: "c-1" })),
    },
    access: { grantAgent: rec("access.grantAgent", () => ok({ id: "pol" })) },
    audit: {
      query: rec("audit.query", (q: { actor_id?: string }) => ok({ events: q.actor_id ? over.events?.actor ?? [] : over.events?.resource ?? [] })),
    },
  };
  return { client: c as never, calls };
}

test("setup stores only the missing reports and creates the parent with read on reports/**", async () => {
  const { client, calls } = fakeHuman({ secrets: [TASK] });
  const r = await setup(client, VAULT, () => {});
  assert.deepEqual(r, { parentId: "p-1", parentKey: "parent-key" });
  assert.deepEqual(calls.filter((c) => c.name === "secrets.set").map((c) => c.args[1]), [OTHER]);
  assert.deepEqual(calls.find((c) => c.name === "access.grantAgent")!.args, [VAULT, "p-1", ["read"], { secretPathPattern: "reports/**" }]);
});

test("setup again reuses the parent and returns no key", async () => {
  const { client, calls } = fakeHuman({ secrets: [TASK, OTHER], parent: true });
  assert.deepEqual(await setup(client, VAULT, () => {}), { parentId: "p-1" });
  assert.ok(!calls.some((c) => c.name === "agents.create" || c.name === "secrets.set"));
});

test("setup stops on 402 without retrying", async () => {
  const { client, calls } = fakeHuman({ set402: true });
  await assert.rejects(setup(client, VAULT, () => {}), /402.*do not retry/);
  assert.equal(calls.filter((c) => c.name === "secrets.set").length, 1);
});

test("spawn makes a child with an expiry and ONE allow, on the task's secret only", async () => {
  const { client, calls } = fakeHuman();
  const now = new Date("2026-11-30T20:00:00.123Z");
  const child = await spawn(client, "p-1", VAULT, 600, now);
  assert.deepEqual(child, { id: "c-1", name: "leash-200000", key: "child-key", expiresAt: "2026-11-30T20:10:00Z" });
  assert.deepEqual(calls.find((c) => c.name === "agents.createChild")!.args, ["p-1", { name: "leash-200000", vault_ids: [VAULT], expires_at: "2026-11-30T20:10:00Z" }]);
  const grants = calls.filter((c) => c.name === "access.grantAgent");
  assert.equal(grants.length, 1);
  assert.deepEqual(grants[0].args, [VAULT, "c-1", ["read"], { secretPathPattern: TASK }]);
});

const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

test("read returns only the size of a value, and the status and reason of a refusal", async () => {
  const got = await read("t", VAULT, TASK, reply(200, { value: "Q4 report secret text" }));
  assert.deepEqual(got, { status: 200, detail: "", bytes: 21 });
  assert.ok(!JSON.stringify(got).includes("secret text"));
  assert.deepEqual(await read("t", VAULT, OTHER, reply(403, { detail: "Insufficient permissions" })), { status: 403, detail: "Insufficient permissions" });
  assert.deepEqual(await read("t", VAULT, TASK, reply(401, { detail: "Token has been revoked" })), { status: 401, detail: "Token has been revoked" });
  await assert.rejects(read("t", VAULT, TASK, reply(402, {})), /402/);
});

test("login returns the token, or the refusal 1Claw gives (expired, revoked)", async () => {
  assert.equal((await login("k", reply(200, { access_token: "jwt" }))).token, "jwt");
  assert.deepEqual(await login("k", reply(401, { detail: "Agent has expired" })), { status: 401, detail: "Agent has expired", token: undefined });
  await assert.rejects(login("k", reply(402, {})), /402/);
});

test("cut deactivates the child", async () => {
  const { client, calls } = fakeHuman();
  await cut(client, "c-1");
  assert.deepEqual(calls.find((c) => c.name === "agents.update")!.args, ["c-1", { is_active: false }]);
});

test("lifeline merges actor and resource events, drops duplicates, oldest first, with names", async () => {
  const child: Child = { id: "c-1", name: "leash-200000", key: "k", expiresAt: "x" };
  const ev = (id: string, action: string, actor_id: string, at: string, metadata = {}) => ({ id, action, actor_id, actor_type: actor_id === "u-1" ? "user" : "agent", metadata, timestamp: `2026-11-30T${at}.123456Z` });
  const created = ev("1", "agent.child_created", "u-1", "20:00:01");
  const { client } = fakeHuman({ events: {
    actor: [ev("3", "policy.denied", "c-1", "20:00:05", { path: OTHER }), ev("2", "auth.agent_token", "c-1", "20:00:03")],
    resource: [ev("4", "agent.tokens_revoked", "u-1", "20:00:09"), created, ev("2", "auth.agent_token", "c-1", "20:00:03")],
  } });
  const rows = await lifeline(client, child, { "p-1": PARENT });
  assert.deepEqual(rows.map((r) => [r.at, r.action, r.by, r.note]), [
    ["20:00:01", "agent.child_created", "you", ""],
    ["20:00:03", "auth.agent_token", "leash-200000", ""],
    ["20:00:05", "policy.denied", "leash-200000", OTHER],
    ["20:00:09", "agent.tokens_revoked", "you", ""],
  ]);
});
