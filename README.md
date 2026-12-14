# leash

**A child agent on a short leash.** A parent agent hands one task to a [1Claw](https://1claw.co) child agent. The
child can reach exactly **one** secret, for **10 minutes**. When the task is done the leash is cut, and 1Claw
revokes the child's token on the spot: the token it is holding stops working, and it can't log in again. 1Claw's
audit log shows the child's whole life.

![leash demo](docs/demo.gif)

## Why I built this

_Build log #04._

- **Goal:** Let report-bot hand a task to a helper agent without handing over its own keys.
- **Snag:** The child agent could read nothing. 1Claw children don't inherit the parent's policies.
- **Fix:** Each child gets its own one-path allow and a 10-minute expiry. When the task is done I deactivate it: its live token is revoked at once, and the audit log shows the whole life.
- **What I learned:** Expiry only stops new logins; a token already issued needs the explicit cut.

## How 1Claw is used

| What | File | 1Claw endpoint / feature |
|---|---|---|
| Parent agent with read on `reports/**`, pinned to one vault | `src/leash.ts` `setup()` | `POST /v1/agents`, `POST /v1/vaults/:id/policies` |
| Child agent with an expiry (children don't count against the plan's agent cap) | `src/leash.ts` `spawn()` | `POST /v1/agents/:id/children` with `expires_at` |
| The leash: the child's own single allow, on `reports/q4` only | `src/leash.ts` `spawn()` | `POST /v1/vaults/:id/policies` |
| The child works: one read allowed, one refused (403) | `src/leash.ts` `login()`, `read()` | `POST /v1/auth/agent-token`, `GET /v1/vaults/:id/secrets/*` |
| Cut the leash: instant revocation | `src/leash.ts` `cut()` | `PATCH /v1/agents/:id {is_active: false}` |
| Expiry: new logins refused once `expires_at` passes | `src/cli.ts` (`demo:expire`) | agent `expires_at` |
| The child's life story | `src/leash.ts` `lifeline()` | `GET /v1/audit/events?actor_id=…` and `?resource_id=…` |

## Demo

Real output (`npm run demo`):

```
1. report-bot hands a task to a child agent: one secret (reports/q4), a 10-minute leash
   leash-192341: child of report-bot, expires 2026-11-30T19:33:41Z
2. The child does its task
   ✓ reports/q4: 38 bytes (value not shown)
   ✗ reports/q3: HTTP 403 Insufficient permissions: no policy grants 'read' on 'reports/q3' to this agent.
     (report-bot itself can read reports/q3: HTTP 200. Children don't inherit the parent's access.)
3. Task done: cut the leash
   ✗ the token it already holds: HTTP 401 Token has been revoked
   ✗ a new login: HTTP 401 Invalid credentials
4. The child's life, from 1Claw's audit log
   19:23:42  agent.child_created    you
   19:23:44  auth.agent_token       leash-192341
   19:23:45  secret.read            leash-192341     reports/q4
   19:23:46  policy.denied          leash-192341     reports/q3
   19:23:49  agent.update           you
   19:23:49  agent.tokens_revoked   you
   (leash-192341 deleted)
```

And `npm run demo:expire`, where the child gets a 20-second leash and the demo waits it out (one wait, no polling):

```
3. Let the leash run out (one 16 s wait, no polling)
   ✗ new login: HTTP 401 Agent has expired
   ! the token it already held: reports/q4 -> HTTP 200. Expiry only stops NEW logins.
   ✗ after cutting the leash, that token: HTTP 401 Token has been revoked
```

## What we learned (checked live, 2026-11-30)

- **Children do not inherit the parent's policies.** The spec says they do, but a child with no policy of its own
  reads nothing, even when its parent can read `reports/**`. So the leash is simply the child's own narrow allow,
  and it can never be wider than that.
- **Expiry stops new logins only.** After `expires_at` a login gets `401 Agent has expired`, but a token minted before
  the deadline keeps working until its own lifetime ends (child tokens lasted 900 s). That is why the demo **cuts**
  the leash when the task ends instead of waiting for expiry. Deactivating revokes the child's tokens immediately.
- **Denied reads are audited** (`policy.denied` with the path), next to `agent.child_created`, `auth.agent_token`,
  `secret.read` and `agent.tokens_revoked`. Live audit events carry `timestamp` and `metadata`; the SDK types call
  them `created_at` and `details`, so `lifeline()` accepts both.
- Deactivated children drop out of `GET /v1/agents/:id/children`, but still appear in `GET /v1/agents`.

## Setup

Node 22.18+ (it runs the `.ts` files directly, no build step) and a human 1Claw key.

```bash
npm install
cp .env.example .env      # your 1ck_ key, and the ID of a vault for the demo
npm run setup             # dummy reports/q3 + reports/q4, and the parent agent (its ID and key go into .env)
npm run demo              # or: npm run demo:expire
```

Every demo deletes its child at the end, even if the run fails halfway.

## Tests

- `npm test`: unit tests with a mocked 1Claw client and `fetch`. No network.
- `npm run smoke`: one live run of the whole lifecycle with assertions (about 12 API calls).
- `vhs docs/demo.tape` re-records the GIF from a live run.
