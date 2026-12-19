# Recommended Messaging Technology for the Platform Communication Library

This document collects the "best for the current platform communication library" recommendations,
based on the library's actual architecture: **host-orchestrated, single shared bus instance**
(`window.__MFE_BRIDGE__`), with remotes composed into the host via Module Federation (one document / one realm),
built on **WHATWG DOM** (`EventTarget` + `CustomEvent`), with Zod validation, dedupe, policy, and a
request/response coordinator.

## Bottom line

- **Best overall for the library as it exists today:** keep **WHATWG DOM `EventTarget` / `CustomEvent`** as the core transport.
- **Best single addition to broaden reach without re-architecting:** **BroadcastChannel** (same-origin multi-tab).
- **Best for cross-origin iframes specifically:** **`MessageChannel` / `postMessage`**.
- Everything else is situational and should **not** replace the core bus.

## Why `EventTarget` / `CustomEvent` wins for the current design

The library runs remotes in **one document / one realm** (Module Federation into the host page). For that:

- Synchronous, in-memory, zero-serialization delivery — no structured-clone cost, can pass live object references.
- No origin / handshake / port plumbing.
- Matches the existing `deliver()` / `subscribe()` implementation and pairs cleanly with Zod validation,
  dedupe, policy, and the request/response coordinator.

Every other option adds serialization, async hops, or coordination complexity that is unnecessary in the
single-document case. It should remain the default.

## Ranking of the alternatives for this library

### Tier 1 — worth adding as optional adapters (real topology gaps)

- **BroadcastChannel** — best complement. For remotes in **separate tabs/windows of the same origin**:
  native pub/sub, no central coordinator, no port handshake. Maps almost 1:1 onto the publish/subscribe API.
  First adapter to add.
- **`MessageChannel` / `postMessage`** — the only correct choice for **cross-origin iframes**.
  Needed for the host↔remote handshake (hand each remote a `MessagePort`). Add only if cross-origin
  embedding is a real requirement.

### Tier 2 — only if a specific non-functional need appears

- **SharedWorker** — useful only for *one authoritative broker* across many tabs, or to offload bus work
  off the main thread. Adds lifecycle/debugging complexity; overkill unless multi-tab coordination is a core feature.
- **Service Worker + Clients API** — only justified if messages must **survive navigations** or coordinate
  with network/cache. Poor general-purpose bus (lifecycle is hostile to low-latency messaging).

### Tier 3 — avoid as the messaging transport

- **`localStorage` `storage` event** — crude, string-only, requires constant property mutation.
  Acceptable only as a fallback signal, not a primary bus.
- **IndexedDB** — a **state store, not a message transport**. Could back the `StateSyncCoordinator` for
  durable snapshots, but is not a messaging channel. Do not use it for events.
- **Plain shared in-memory references** — already effectively covered by the shared bus; no need to formalize further.

## Recommended strategy: one model, pluggable transports

The bus is abstracted behind a typed API, so the ideal end state keeps the messaging model unchanged and
makes only the transport pluggable.

```text
Contracts + Zod + Policy + Dedupe + Request/Response   <- unchanged "messaging model"
                     |
            Transport adapter (pluggable)
        +------------+-------------+--------------+
   EventTarget    BroadcastChannel  MessageChannel  (WebSocket/SSE -> backend)
  (default, same   (same-origin      (cross-origin
   document)        multi-tab)        iframes)
```

Concrete steps:

1. **Keep `EventTarget` / `CustomEvent` as the default transport** in `bus.ts`.
2. Extract the transport behind a small interface (e.g. `postRaw(message)` + `onRaw(handler)`) so
   `deliver()` / `subscribe()` don't hardcode the DOM target.
3. Add a **BroadcastChannel adapter** first (highest value, lowest complexity), then a `MessageChannel`
   adapter only if cross-origin iframes become a requirement.
4. Treat **IndexedDB** purely as optional durable backing for state sync, never as the event channel.

## Topology cheat sheet

| Topology | Recommended transport |
| --- | --- |
| Remotes in one host page (Module Federation, same document) | **WHATWG DOM `EventTarget` / `CustomEvent`** (current default) |
| Same-origin, multiple tabs/windows | **BroadcastChannel** (or SharedWorker as a broker) |
| Cross-origin iframes | **`MessageChannel` / `postMessage`** |
| Server-driven cross-remote events | **WebSocket / SSE** adapter into the Host Bridge |
| Durable shared state | **IndexedDB** backing the `StateSyncCoordinator` (not for events) |
