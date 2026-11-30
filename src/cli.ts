import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { cut, human, lifeline, login, must, read, setup, spawn, OTHER, PARENT, TASK, type Client } from "./leash.ts";

function need(name: string, prefix = ""): string {
  const v = process.env[name];
  if (!v?.startsWith(prefix)) throw new Error(`Set ${name}${prefix && ` (${prefix}...)`} in .env (see .env.example)`);
  return v;
}

/** Sets one KEY=value line in .env without printing the value. */
function saveEnv(name: string, value: string) {
  const lines = (existsSync(".env") ? readFileSync(".env", "utf8") : "").split("\n").filter((l) => l && !l.startsWith(`${name}=`));
  writeFileSync(".env", [...lines, `${name}=${value}`].join("\n") + "\n", { mode: 0o600 });
}

// 1Claw refusals can run to several sentences; the first one says it.
const says = (r: { status: number; detail: string }) => `HTTP ${r.status}${r.detail ? ` ${r.detail.split(/(?<=\.)\s/)[0]}` : ""}`;

async function removeChild(h: Client, vaultId: string, childId: string) {
  for (const p of must("list policies", await h.access.listGrants(vaultId)).policies) {
    if (p.principal_id === childId) must("remove child policy", await h.access.revoke(vaultId, p.id));
  }
  must("delete child", await h.agents.delete(childId));
}

async function demo(expire: boolean) {
  const h = human(need("ONECLAW_API_KEY", "1ck_"));
  const vaultId = need("ONECLAW_VAULT_ID");
  const parentId = need("ONECLAW_PARENT_ID");
  const seconds = expire ? 20 : 600;

  console.log(`1. ${PARENT} hands a task to a child agent: one secret (${TASK}), a ${expire ? "20-second" : "10-minute"} leash`);
  const child = await spawn(h, parentId, vaultId, seconds);
  console.log(`   ${child.name}: child of ${PARENT}, expires ${child.expiresAt}`);

  try {
    console.log("2. The child does its task");
    const session = await login(child.key);
    if (!session.token) throw new Error(`child login: ${says(session)}`);
    const task = await read(session.token, vaultId, TASK);
    console.log(task.bytes !== undefined ? `   ✓ ${TASK}: ${task.bytes} bytes (value not shown)` : `   ✗ ${TASK}: ${says(task)}`);
    const other = await read(session.token, vaultId, OTHER);
    console.log(`   ✗ ${OTHER}: ${says(other)}`);
    const parentKey = process.env.ONECLAW_PARENT_KEY;
    if (parentKey?.startsWith("ocv_")) {
      const p = await login(parentKey);
      const pr = p.token ? await read(p.token, vaultId, OTHER) : p;
      console.log(`     (${PARENT} itself can read ${OTHER}: HTTP ${pr.status}. Children don't inherit the parent's access.)`);
    }

    if (expire) {
      const wait = Date.parse(child.expiresAt) - Date.now() + 3000;
      console.log(`3. Let the leash run out (one ${Math.ceil(wait / 1000)} s wait, no polling)`);
      await sleep(Math.max(0, wait));
      console.log(`   ✗ new login: ${says(await login(child.key))}`);
      const late = await read(session.token, vaultId, TASK);
      console.log(`   ! the token it already held: ${TASK} -> HTTP ${late.status}. Expiry only stops NEW logins.`);
      await cut(h, child.id);
      console.log(`   ✗ after cutting the leash, that token: ${says(await read(session.token, vaultId, TASK))}`);
    } else {
      console.log("3. Task done: cut the leash");
      await cut(h, child.id);
      console.log(`   ✗ the token it already holds: ${says(await read(session.token, vaultId, TASK))}`);
      console.log(`   ✗ a new login: ${says(await login(child.key))}`);
    }

    await sleep(1500); // one pause so the last audit events are written
    console.log("4. The child's life, from 1Claw's audit log");
    for (const r of await lifeline(h, child, { [parentId]: PARENT })) {
      console.log(`   ${r.at}  ${r.action.padEnd(22)} ${r.by.padEnd(16)} ${r.note}`);
    }
  } finally {
    await removeChild(h, vaultId, child.id); // always: a crashed run must not leave a child behind
    console.log(`   (${child.name} deleted)`);
  }
}

async function main([cmd, ...args]: string[]) {
  if (cmd === "setup") {
    const r = await setup(human(need("ONECLAW_API_KEY", "1ck_")), need("ONECLAW_VAULT_ID"));
    saveEnv("ONECLAW_PARENT_ID", r.parentId);
    if (r.parentKey) saveEnv("ONECLAW_PARENT_KEY", r.parentKey);
    console.log("Ready: npm run demo");
  } else if (cmd === "demo") {
    await demo(args.includes("--expire"));
  } else {
    console.log("usage: npm run setup | npm run demo | npm run demo:expire");
    process.exitCode = cmd ? 1 : 0;
  }
}

main(process.argv.slice(2)).catch((e) => {
  console.error(`leash: ${e.message}`);
  process.exit(1);
});
