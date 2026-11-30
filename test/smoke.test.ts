// Live check against the real 1Claw API: npm run smoke (needs .env from `npm run setup`). About 12 calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cut, human, login, must, read, spawn, OTHER, TASK } from "../src/leash.ts";

test("smoke: a child reads its one secret, is refused the other, and is dead once the leash is cut", { skip: process.env.ONECLAW_SMOKE !== "1" }, async () => {
  const h = human(process.env.ONECLAW_API_KEY!);
  const vaultId = process.env.ONECLAW_VAULT_ID!;
  const child = await spawn(h, process.env.ONECLAW_PARENT_ID!, vaultId, 120);
  try {
    const s = await login(child.key);
    assert.equal(s.status, 200);
    assert.equal((await read(s.token!, vaultId, TASK)).status, 200);
    assert.equal((await read(s.token!, vaultId, OTHER)).status, 403);
    await cut(h, child.id);
    assert.equal((await read(s.token!, vaultId, TASK)).status, 401);
    assert.equal((await login(child.key)).status, 401);
  } finally {
    for (const p of must("list policies", await h.access.listGrants(vaultId)).policies) if (p.principal_id === child.id) await h.access.revoke(vaultId, p.id);
    await h.agents.delete(child.id);
  }
});
