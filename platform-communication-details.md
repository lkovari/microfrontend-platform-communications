# @lkovari/microfrontend-platform-communication — integration reference

This document is derived from the published package’s source layout (`mfe-platform-communication/`), not from README prose alone. It is intended for humans and for tooling (for example another AI) that must wire **@lkovari/microfrontend-platform-communication@^0.3.2** into a **modern Angular host** and **Angular remotes** in a native-federated or shell-plus-remote setup.

**Companion docs (repository root):** [README.md](README.md) (overview, security, tech stack), [examples/README.md](examples/README.md) (runnable MF harness + integration recipes), [fe-comm-whatandwhy.md](fe-comm-whatandwhy.md) (WHATWG DOM vs cross-context messaging rationale), [mfe-platform-communication/CHANGELOG.md](mfe-platform-communication/CHANGELOG.md) (migrations).

---

## 0. What changed in 0.3.0 (additive, opt-in)

Three additive, backward-compatible features were added on top of `0.2.1`. Existing `publish` / `subscribe` / `request` code keeps working unchanged.

| Feature | Surface | Default |
|---------|---------|---------|
| **Token-gated bridge access** | `CreateHostBridgeOptions.accessToken?`, `generateAccessToken()`, `getBus(token?)` / `tryPublish(message, token?)`, `provideRemotePlatformBus({ accessToken })`, new `HostBridgeError` code `'unauthorized'` | **Off** unless `accessToken` is configured (§3.3, §10.1, §14) |
| **Kind-aware runtime behavior** | `bus.sendCommand(command): Promise<AckResult>` (ACK bounded by `ackTimeoutMs`); `request()` falls back to query `timeoutMs`; `request()` enforces response `messageName === expectedResult` when no validator is passed | Always on, but only acts when the relevant schema fields are present (§4.2, §5, §12) |
| **Registry auto-registration** | `CreateBusOptions.autoRegisterTopics?`, `TopicRegistry.registerFromValidators()`, static `TopicRegistry.fromValidators()`, `TopicRegistry.getRegistration()`, `versionedMessageSchema(schema, version)` | **Off** unless `autoRegisterTopics: true`; explicit `register()` entries always win (§8) |

See [mfe-platform-communication/CHANGELOG.md](mfe-platform-communication/CHANGELOG.md) `[0.3.0]` for the full rationale and migration table.

---

## 0.1 What changed in 0.3.1 (documentation and toolchain)

No production source-logic or public-API changes. See [CHANGELOG.md](mfe-platform-communication/CHANGELOG.md) `[0.3.1]`:

| Area | Change |
|------|--------|
| **Angular devDependency** | Local `@angular/core` / `@angular/compiler` aligned to `^19.0.0` to match the CI matrix (peer range unchanged) |
| **`patch` semantics docs** | Documented RFC 7396-style merge-patch: `null` deletes a key; literal `null` requires `replace` |
| **Request/response contract docs** | Emphasized `response.causationId === request.messageId` as a runtime-enforced rule |
| **`accepted: true` semantics docs** | Clarified that `tryPublish` acceptance means queued for delivery, not delivered to subscribers |

---

## 0.2 What changed in 0.3.2 (adapter lifecycle + test coverage)

See [CHANGELOG.md](mfe-platform-communication/CHANGELOG.md) `[0.3.2]`:

| Area | Change |
|------|--------|
| **React / Vue bus disposal** | `BusProvider` and `createBusPlugin` now call `bus.dispose()` on unmount, matching Angular `provideBus` `DestroyRef` teardown |
| **State `patch` tests** | Coverage for `null`-delete at top level and nested keys, and for “literal `null` requires `replace`” |
| **Policy and validator guards** | Tests for default sensitivity policy, `enableDefaultSensitivityPolicy: false`, custom-policy composition, unregistered `messageName` rejection, and `allowUnregisteredMessageNames` opt-in |
| **Dedupe window expiry** | New `test/dedupe.spec.ts` — gate expiry from first sighting and bus re-acceptance after window elapses |
| **Request lifecycle** | Tests for in-flight `request()` rejection on `dispose()` and independent concurrent request resolution by `causationId` |
| **`sendCommand` error paths** | Tests for validation Nack and dedupe Nack (non-timeout failure modes) |
| **Host-bridge `return-existing`** | Tests for mismatch on `appId`, bus instance, and `stateSync` options |

Test suite: **125** tests across 7 files (was 104). Full per-test descriptions: repository **`README.md`** § “Test list with purpose”.

---

## 1. Package facts

| Field | Value |
|--------|--------|
| npm name | `@lkovari/microfrontend-platform-communication` |
| Version in repo | `0.3.2` (PoC `0.x`; see repository overview for production checklist) |
| `type` | `module` |
| `sideEffects` | `false` (tree-shake friendly) |
| Runtime dependency | `zod` `^3.23.8` (always install; used for validators) |
| Build target (library) | ES2022 (`tsup` `target: 'es2022'`) |

**Peer dependencies** (all marked optional in `peerDependenciesMeta`; install what you use):

- `@angular/core` `>=17.0.0` — Angular integration
- `rxjs` `>=7.0.0` — used by `BusService.messages$()` only
- `react` `>=18.0.0`, `vue` `>=3.3.0` — optional adapters

**Engines** (package metadata): Node `>=18.17.0`; package manager example in repo uses `pnpm@9`.

**Package scripts** (in `mfe-platform-communication/package.json`): `build`, `build:types`, `test`, `test:watch`, `test:coverage`, `export:schemas` (writes `contracts-snapshot/*.json` via `scripts/export-schemas.mts`), `lint`, `typecheck`, `format`, `prepublishOnly`, `release`.

**Install**

```bash
npm install @lkovari/microfrontend-platform-communication@^0.3.2 zod
```

Angular projects already have `@angular/core`; add `rxjs` if not present.

---

## 2. Public entry points (`package.json` `exports`)

The published artifact exposes **six** conditional entry points (`import` / `require` / `types`):

| Subpath | Role |
|---------|------|
| `@lkovari/microfrontend-platform-communication` | Re-exports **contracts**, **schemas**, **core** only (root `src/index.ts`) |
| `@lkovari/microfrontend-platform-communication/contracts` | Type-only contracts (`MessageBase`, message kinds, `AckResult`, …) |
| `@lkovari/microfrontend-platform-communication/schemas` | Zod schemas for messages (`MessageBaseSchema`, `EventMessageSchema`, …) plus `versionedMessageSchema(schema, version)` |
| `@lkovari/microfrontend-platform-communication/core` | `createBus`, `Bus`, `PublishOutcome`, `createHostBridge`, `generateAccessToken`, `isValidMfeBridgeHandle`, `MFE_BRIDGE_PROTOCOL_VERSION`, `TopicRegistry`, `attachStateSync`, `RequestResponseCoordinator`, `createDedupeGate`, `createMessageQueue`, `defaultSensitivityPolicy`, `composePolicies`, `ConsoleObservabilityAdapter`, error classes |
| `@lkovari/microfrontend-platform-communication/angular` | `BUS_TOKEN`, `HOST_BRIDGE_TOKEN`, `provideBus`, `provideHostBridge`, `provideRemotePlatformBus`, `injectBus`, `injectHostBridge`, `BusService`, `HostBridgeService` |
| `@lkovari/microfrontend-platform-communication/react` | `BusContext`, `BusProvider`, `BusProviderProps`, `HostBridgeProvider`, `useBus`, `useSubscribe`, `usePublish` |
| `@lkovari/microfrontend-platform-communication/vue` | `BusKey`, `HostBridgeKey`, `createBusPlugin`, `createHostBridgePlugin`, `useBus`, `useSubscribe` |

**Implication for tree-shaking:** Import from the smallest surface you need (for example `.../angular` in apps, `.../contracts` in shared contract libs).

**Not exported from public entry points:** `ValidationDescriptorSchema` (defined in `message-base.schema.ts` but omitted from `schemas/index.ts`); Vue `internal-app-bus.ts`; core `bus-event.ts` (`readBusMessageFromEvent` is internal to delivery).

### 2.1 TypeScript: `moduleResolution` and `Window`

- Use **`moduleResolution`: `"bundler"`** (typical Angular CLI) or **`"node16"` / `"nodenext"`** so `package.json` `exports` resolve correctly for subpaths like `.../angular` and `.../core`.
- The library declares **`window.__MFE_BRIDGE__`** via `declare global` in the host-bridge module. Importing symbols from **`@lkovari/microfrontend-platform-communication/core`** (or anything that re-exports that module) pulls in the merged **`Window`** shape for TypeScript. If you only read the handle without importing from the package, add your own ambient declaration matching `MfeBridgeHandle` or import `isValidMfeBridgeHandle` once for the side effect of types.

---

## 3. Architectural model (what the library actually does)

### 3.1 In-process event bus

`createBus` builds a **`Bus`** instance backed by a browser **`EventTarget`**. Messages are dispatched as `CustomEvent` instances with a fixed internal `type` string (`@lkovari/microfrontend-platform-communication/message`). Subscribers register listeners; delivery is queued (`sync` or `microtask`).

The message queue (`src/core/dispatcher.ts`) uses a **`flushing` guard** in **`sync`** mode so nested publishes during handler execution are queued rather than recursing on the call stack without bound (see `test/bus.spec.ts` re-entrancy tests).

There is **no** `postMessage`, **no** WebSocket, and **no** cross-origin transport in this package. All participants that should communicate must share the **same `Bus` instance** (same JavaScript realm / same bundle runtime as the shell).

### 3.2 Host-mediated remotes

The tests encode the intended MFE rule explicitly: **two separate `createBus` instances do not deliver to each other**. Remotes that each instantiate their own bus are isolated. **Cross-remote traffic** happens when every party uses **`bridge.getBus()`** from the **same** `MfeBridgeHandle` (single shared bus), typically owned by the shell.

### 3.3 Window bridge handle

`createHostBridge` assigns **`window.__MFE_BRIDGE__`** to an **`MfeBridgeHandle`** (when `window` exists). That handle exposes:

- `protocolVersion` — constant `MFE_BRIDGE_PROTOCOL_VERSION` (`1`)
- `appId`, `remotes` — metadata (remotes list is not enforced as ACL in core; it documents intent — see **§7**)
- `getBus(token?)` — the shared `Bus`; **`token`** is required only when the bridge was created with an `accessToken` (see **§3.4**)
- `getSnapshot?(stateKey)` — when `stateSync` is enabled; returns `unknown` (narrow in app code, e.g. with Zod)
- `tryPublish(message, token?)` — **never throws** for publish-time failures; returns `Ack` or `Nack` (including `errorCode: 'dedupe'` for duplicate `messageId`, and `errorCode: 'unauthorized'` for a missing/wrong token)
- `dispose()` — tears down optional state sync listener and clears `window.__MFE_BRIDGE__` if it still points at this handle

**`tryPublish` normalization:** Missing `messageId`, `correlationId`, or `occurredAtUtc` are filled with `crypto.randomUUID()` / `new Date().toISOString()` before `bus.attemptPublish()`. Validation and policy still run on the normalized message. Duplicate `messageId` within the dedupe window returns **`Nack`** with `errorCode: 'dedupe'` (not silent accept). The token check (when configured) runs **first**, before normalization, and a failure returns **`Nack`** with `errorCode: 'unauthorized'`.

**Conflict policies** (`CreateHostBridgeOptions.onConflict`, default `'throw'`):

- `'throw'` — if a valid bridge already exists on `window`, throws `HostBridgeError`
- `'return-existing'` — returns existing handle if shape matches same `appId`, same `bus` reference, same `remotes` array, and `stateSync` options deep-equal via `JSON.stringify`
- `'replace'` — disposes prior valid handle or deletes invalid `window.__MFE_BRIDGE__`, then installs the new one

**Validation helper:** `isValidMfeBridgeHandle(value)` performs structural checks (protocol version, `appId` string, `remotes` array, `getBus` / `tryPublish` / `dispose` functions).

**SSR and non-browser runtimes:** When `typeof window === 'undefined'`, `createHostBridge` still returns a full **`MfeBridgeHandle`** (bus, `tryPublish`, `dispose`, state sync) but **does not** read or write `window.__MFE_BRIDGE__`. Remotes that rely on the global handle must run in a browser context after the shell has attached the bridge.

### 3.4 Token-gated bridge access (0.3.0, opt-in)

Because `window.__MFE_BRIDGE__` is a global, **any** script on the page could call `getBus()` / `tryPublish()` regardless of the `remotes` list. `0.3.0` adds an **optional** access token to raise the bar against trivial injection:

- The host passes **`accessToken`** to `createHostBridge` (or `provideHostBridge` / React `HostBridgeProvider` / Vue `createHostBridgePlugin`). Generate one with **`generateAccessToken()`** — a 128-bit CSPRNG hex string from `crypto.getRandomValues`.
- Remotes must present the token via **`getBus(token)`** / **`tryPublish(message, token)`** (or **`provideRemotePlatformBus({ accessToken })`**).
- The token lives **only in a closure** inside `createHostBridge`; it is **never** a readable property on the handle, so holding a reference to `window.__MFE_BRIDGE__` is not enough to obtain the bus.
- Comparison is **constant-time** (`tokensEqual`). A missing/wrong token throws **`HostBridgeError`** with **`code: 'unauthorized'`** from `getBus()`, and returns an **`unauthorized` `Nack`** from `tryPublish()`.
- **Backward compatible:** when no `accessToken` is configured, `getBus()` / `tryPublish()` work with no token, exactly as in `0.2.1`.

**Security scope:** this mitigates *random/trivial* injection only. It is **not** a full security model — `source` / `allowedPublishers` remain conventions, payloads are not encrypted, and remotes are not sandboxed (see **§14**). Distribute the token out-of-band to legitimate remotes (for example a shared build-time constant or host-provided config).

```43:51:mfe-platform-communication/src/core/host-bridge.ts
export function generateAccessToken(): string {
  const bytes = new Uint8Array(ACCESS_TOKEN_BYTES);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}
```

---

## 4. Message contracts (types + Zod)

Types are `z.infer<>` of the schemas in `src/schemas/*.schema.ts`. **Every published message must pass** the Zod schema registered under `messageName` in `CreateBusOptions.validators`, unless `allowUnregisteredMessageNames: true`.

### 4.1 `MessageBase` (all kinds)

From `MessageBaseSchema` (`strict` objects):

| Field | Constraints |
|--------|----------------|
| `messageName` | string, min length 1 |
| `messageVersion` | integer, positive |
| `messageId` | UUID string |
| `correlationId` | UUID string |
| `causationId` | optional UUID |
| `source` | string, min length 1 (publisher identity; used with `TopicRegistry`) |
| `target` | optional string, min length 1 — **subscriber routing** (see §6 and §7) |
| `occurredAtUtc` | `z.string().datetime({ offset: true })` — ISO datetime **with offset** |
| `kind` | `'event' \| 'command' \| 'query' \| 'state' \| 'user-context'` |
| `sensitivity` | `'public' \| 'internal' \| 'restricted'` |
| `validationDescriptor` | optional strict object with optional `required`, `min`, `max` (Zod schema exists as `ValidationDescriptorSchema` in source but is **not** re-exported from `@…/schemas`) |

### 4.2 Kind-specific fields

- **Event** (`EventMessageSchema`): `kind: 'event'`, `eventKind` (string), `payload` unknown.
- **Command** (`CommandMessageSchema`): `kind: 'command'`, `commandName`, `payload`, optional `ackTimeoutMs`.
- **Query** (`QueryMessageSchema`): `kind: 'query'`, `queryName`, `payload`, optional `expectedResult`, optional `timeoutMs`.
- **State** (`StateMessageSchema`): `kind: 'state'`, `stateKey`, `operation` (`replace` \| `patch` \| `remove` \| `reset`), `revision` (non-negative int), `payload` unknown.
- **User context** (`UserContextMessageSchema`): `kind: 'user-context'`, `payload` matching `UserContextSchema` (`userId`, `displayName`, `rolesForUi`, optional `avatarUrl` with **`.url()`** validation, `tenantId`, `locale`, `featureFlags`, `sessionVersion`).

**Kind-aware runtime fields (0.3.0):** `CommandMessage.ackTimeoutMs`, `QueryMessage.timeoutMs`, and `QueryMessage.expectedResult` were schema-only in `0.2.1` (the bus ignored them). As of `0.3.0` the bus **acts on them** by re-parsing the outgoing message with **`CommandMessageSchema`** / **`QueryMessageSchema`** (`safeParse` in `bus.ts`) — the message must satisfy the full kind schema for these fields to take effect:

- **`CommandMessage.ackTimeoutMs`** — used by **`bus.sendCommand(command)`** as the ACK wait window (default `5000` ms). `bus.publish(command)` stays fire-and-forget and ignores it (see **§5.1** / **§12**).
- **`QueryMessage.timeoutMs`** — used by **`bus.request(req)`** as a fallback when you omit the explicit `timeoutMs` argument (resolution order: explicit arg → query `timeoutMs` → `5000` ms default).
- **`QueryMessage.expectedResult`** — when set **and** no response validator is passed to `request()`, the bus asserts the response **`messageName === expectedResult`** (throws `BusValidationError` `code: 'validation'` otherwise). Passing a Zod response validator takes precedence over this check.

These are still optional fields; messages that omit them behave exactly as before.

Exported schema symbols include: `MessageBaseSchema`, `MessageKindSchema`, `SensitivitySchema`, `EventMessageSchema`, `CommandMessageSchema`, `QueryMessageSchema`, `StateMessageSchema`, `StateOperationSchema`, `UserContextSchema`, `UserContextMessageSchema`.

### 4.3 Extending schemas for domain topics

Production code should **extend** base schemas with stricter `payload` (and optionally literal `messageName` / `stateKey`), as in tests:

- `EventMessageSchema.extend({ payload: z.object({ ... }) })`
- `StateMessageSchema.extend({ stateKey: z.literal('person'), payload: PersonSchema })`

Register the **extended** schema in `validators[messageName]`.

---

## 5. `createBus(options)` — `CreateBusOptions`

| Option | Type | Behavior |
|--------|------|-----------|
| `appId` | `string` | Stored on `bus.appId`; default `subscriberId` for `subscribe()` when `subscriberId` omitted |
| `defaultSubscriberId` | `string?` | Overrides default subscriber id for subscriptions |
| `dispatch` | `'sync' \| 'microtask'` | Default `'microtask'`. `sync` runs handlers before `publish` returns; `microtask` defers |
| `dedupe` | `{ enabled: true; windowMs: number }?` | Dedupe is **off** unless `enabled === true` (a `windowMs`-only object is ignored). Drops duplicate `messageId` within window; same id is accepted again after the window elapses from first sighting |
| `validators` | `Readonly<Record<string, ZodTypeAny>>` | **Required** key: `messageName` → Zod schema |
| `policy` | `(message: MessageBase) => void?` | Composed **after** optional default sensitivity policy |
| `registry` | `TopicRegistry?` | Publisher/subscriber ACL + version window per topic |
| `autoRegisterTopics` | `boolean?` | **0.3.0.** If `true`, builds (or augments) the registry by calling `registry.registerFromValidators(validators)` — deriving topics and `messageVersion` ranges from the Zod schemas. Explicit `register()` entries always win (§8) |
| `allowUnregisteredMessageNames` | `boolean?` | If `true`, unknown `messageName` skips schema validation |
| `messageTtlMs` | `number?` | If set, rejects stale `occurredAtUtc` vs `Date.now()` |
| `enableDefaultSensitivityPolicy` | `boolean?` | Default `true`. If `true`, **`sensitivity: 'restricted'`** throws `BusPolicyError` |
| `onDispatchError` | `(error: unknown) => void?` | Swallows errors from synchronous preparation on **`publish`** / **`request`** publish leg instead of throwing (unless **`failFastOnDispatchError`**) |
| `failFastOnDispatchError` | `boolean?` | When **`true`** and **`onDispatchError`** is set, preparation failures during **`request`** / **`sendCommand`** (the `fromRequest: true` publish leg) **rethrow** after **`onDispatchError`**, and the waiter is **cancelled** (avoids silent timeout waiters) |
| `onDedupe` | `(message: MessageBase) => void?` | Called when a duplicate **`messageId`** is dropped within the dedupe window ( **`attemptPublish`** path; **`publish`** treats dedupe as a rejected prep outcome when not using `attemptPublish`) |
| `onSubscriberError` | `(error: unknown) => void?` | Async **`subscribe`** handler rejections and **`observeAll`** sync throws; **preferred over** `onDispatchError` for subscriber failures; falls back to `onDispatchError` then `console.error` |
| `observability` | `ObservabilityAdapter?` | Hooks for publish, subscribe errors, request timeout, and general errors (`ConsoleObservabilityAdapter` provided) |

### 5.1 Publish pipeline, `request`, dedupe, `attemptPublish`, and `onDispatchError`

Every **`publish`** / **`attemptPublish`** / **`request`** / **`sendCommand`** call runs the same **synchronous preparation** (`prepareSync` in `bus.ts`) **before** queueing delivery:

1. Optional **TTL** check on `occurredAtUtc` (when `messageTtlMs` is set)
2. **Zod validation** against `validators[messageName]` (skipped when `allowUnregisteredMessageNames: true` and name is unregistered)
3. **Dedupe** gate on `messageId` (when enabled)
4. **Policy** chain (`defaultSensitivityPolicy` when enabled, then custom `policy`)
5. **`TopicRegistry.assertCanPublish`** (no-op when topic is unknown)
6. **`registerBeforeDeliver` hooks** (including state sync) — a thrown error aborts publish; subscribers never receive the message

Delivery itself is queued (`sync` or `microtask`), then **`RequestResponseCoordinator.tryResolve`** runs on the delivered message.

`bus.request` registers a pending waiter for **`req.messageId`**, then runs the same synchronous path as **`publish`** via **`runPublish(..., fromRequest: true)`**.

- **Dedupe on `request`:** If **`messageId`** is duplicate within the dedupe window, **`request`** **rejects immediately** with `BusValidationError` (`code: 'dedupe'`) and **`cancelRequest`** clears the waiter. This is **not** a silent timeout.
- **`failFastOnDispatchError: true`:** With **`onDispatchError`**, validation/policy/registry/TTL failures during the **`request`** publish leg **rethrow** after **`onDispatchError`**, and the waiter is **cancelled** in the surrounding **`catch`**.
- **`onDispatchError` without `failFastOnDispatchError`:** Preparation failures on the **`request`** leg call **`onDispatchError`** and return **`{ status: 'rejected' }`** without throwing; the **`request`** promise may still **wait until timeout** unless a response arrives. The same timeout trap applies if you use **`publish`** alone with swallowed errors.
- **`publish` / `attemptPublish`:** **`publish`** throws on preparation failure (unless swallowed by **`onDispatchError`**). **`attemptPublish`** returns **`PublishOutcome`**: **`delivered`**, **`dedupe`**, or **`rejected`** without throwing for dedupe/rejected prep outcomes. **`tryPublish`** on the host bridge uses **`attemptPublish`** and maps **`dedupe`** → **`Nack`** (`errorCode: 'dedupe'`).
- **`sendCommand` (0.3.0):** registers a waiter on **`command.messageId`** (like `request`) using the command's **`ackTimeoutMs`** (default 5000 ms), then runs the same `runPublish(..., fromRequest: true)` path. Unlike `request`, it **never throws** — publish-time failures (`dedupe` / `rejected`) cancel the waiter and resolve a **`Nack`**, no acknowledgement within the window resolves a **timeout `Nack`**, and an acknowledgement resolves an **`Ack`** (`correlationId` taken from the ack, falling back to the command's `correlationId`). The acknowledgement is any message with `causationId === command.messageId`; its `messageName` is not constrained and **no response-body validation** is performed.

**`Bus` API**

- `publish(message)` — validates, dedupes, policy, registry, hooks, then queues delivery; throws on prep failure unless **`onDispatchError`** swallows
- `attemptPublish(message)` — same prep path as **`publish`**; returns **`PublishOutcome`** instead of throwing for dedupe/rejected prep
- `sendCommand(command)` — **0.3.0.** Publishes `command` and **awaits an acknowledgement**: any message whose **`causationId === command.messageId`**, bounded by **`ackTimeoutMs`** (default **5000** ms). Resolves **`Ack`** on acknowledgement, or **`Nack`** (`errorCode: 'timeout' | 'dedupe' | 'delivery' | …`) — it **does not throw**. Use plain `publish` for fire-and-forget commands (§12)
- `request(req, timeoutMs?, responseValidator?)` — waiter keyed by **`req.messageId`**; after a matching response arrives, the bus **re-checks** **`response.causationId === req.messageId`** and throws **`BusValidationError`** (`code: 'validation'`) on mismatch. Timeout resolution: explicit `timeoutMs` → query **`timeoutMs`** field → **5000** ms default (**0.3.0**). Typed response requires the **third** argument **`ZodType<TRes>`** (`safeParse` inside bus); without a validator, a query's **`expectedResult`** (if set) is enforced against the response `messageName` (**0.3.0**). **Dedupe** and **`failFast`** paths reject/cancel as above.
- `subscribe(messageName, handler, options?)` — handler receives **`MessageBase`**; narrow with your topic Zod schema in the handler when you need typed **`payload`**
- `observeAll(handler)` — all messages that pass event detail parsing (`readBusMessageFromEvent` in `bus-event.ts`)
- `registerBeforeDeliver(handler)` — synchronous hook before queue (used by state sync); returning normally continues; **throwing** aborts publish
- `dispose()` — removes all listeners and `registerBeforeDeliver` hooks; **`RequestResponseCoordinator.dispose()`** rejects every pending **`request`** / **`sendCommand`** waiter with **`BusValidationError`** (`message: 'bus disposed'`, **`code: 'delivery'`**)

**Errors**

- `BusValidationError` — validation / timeout / delivery semantics; has `code: BusErrorCode`
- `BusPolicyError` — policy / registry; has `code`
- `HostBridgeError` — bridge lifecycle / global conflict / access; **`code`** is one of **`'conflict'`** (bridge already present or incompatible reuse), **`'invalid-global'`** (`window.__MFE_BRIDGE__` set to a non-handle), **`'mismatch'`** (`onConflict: 'return-existing'` but options differ from the existing handle), **`'unauthorized'`** (0.3.0 — `getBus(token)` called with a missing/wrong token when an `accessToken` is configured)

`BusErrorCode`: `'validation' | 'unauthorized' | 'incompatible-version' | 'delivery' | 'timeout' | 'dedupe' | 'unknown'`.

**Ack / Nack** (`envelopes.ts`): `AckResult` is discriminated union `accepted: true` vs `false` with `errorCode`, `message`, `receivedAtUtc`.

### 5.2 Observability (`ObservabilityAdapter`)

Optional **`observability`** on `CreateBusOptions`. Hooks:

| Hook | When invoked |
|------|----------------|
| `onPublish(message)` | Start of `runPublish` (before synchronous prep) |
| `onDeliver(message)` | Immediately before `EventTarget.dispatchEvent` |
| `onError(error, context)` | Publish/request prep failures (`context: 'dispatch'` or `'request'`), async **`subscribe`** failures (`'subscriber'`), **`observeAll`** sync throws (`'observeAll'`) |
| `onRequestTimeout(requestMessageId)` | **`request`** or **`sendCommand`** waiter times out |

**`ConsoleObservabilityAdapter`** (exported from `core`) logs to `console.info` / `console.warn` / `console.error` with a `[mfe-bus]` prefix.

**Delivery-time parsing:** `readBusMessageFromEvent` (`bus-event.ts`) re-parses `CustomEvent.detail` with `MessageBaseSchema.passthrough()`; invalid or non-`CustomEvent` payloads are **silently ignored** by **`subscribe`** / **`observeAll`** listeners.

---

## 6. Targeted delivery (`target` + `subscriberId`)

Handlers only receive an event if:

1. `detail.messageName === messageName` passed to `subscribe`, and  
2. Either `detail.target` is **undefined** (broadcast), **or** `detail.target === subscriberId` for that subscription.

`subscriberId` defaults to `defaultSubscriberId ?? appId`.

**Patterns from tests**

- Host broadcasts to all remotes: omit `target` on message; each remote subscribes with its own `subscriberId`.
- Host → one remote: set `message.target` to that remote’s `subscriberId`.
- Remote → host: host subscribes with default id (host `appId` / `defaultSubscriberId`); remote publishes with `target: 'shell-host'` (or whatever id the host subscriber uses). Prefer reading **`handle.appId`** from **`window.__MFE_BRIDGE__`** when the shell’s bus id should drive targeting (see **§7**).

---

## 7. Module Federation names vs bus identity (`source`, `target`, `subscriberId`)

There is **no automatic “who am I?”** from Webpack or Module Federation. Federation exposes **build-time** remote names (for example in `remotes` / `exposes`). **The platform bus does not read those.** `appId` and participant ids on the bus are **plain strings** you agree on and pass into `provideBus`, `subscribe`, and `publish`.

Strings like **`mf_remote_a`** vs **`mf_remote_b`** on the bus are whatever you **standardize** (often aligned with federation names for human sanity, but **not** wired automatically).

### 7.1 What actually registers identities?

**Host bus** — `createBus` / `provideBus`:

- **`appId`** — default identity for this runtime side of the bus (also the default **`subscriberId`** when `subscribe` omits one, unless **`defaultSubscriberId`** overrides it).
- **`defaultSubscriberId`** (optional) — overrides that default subscriber id for subscriptions.

**Host bridge** — `provideHostBridge({ remotes: [...] })`:

- Puts **`window.__MFE_BRIDGE__`** with **`appId`**, **`remotes`**, **`getBus()`**, and the rest of **`MfeBridgeHandle`**.
- The **`remotes`** array is **metadata** (“documents intent”); the **core** library does **not** use it as an automatic ACL for routing. Routing is done with **`target`** + **`subscriberId`** (see §6).

**“Registration”** in practice: the host configures **bus + bridge**; each remote attaches to the **same** `Bus` via **`getBus()`** and picks a **`subscriberId`** when calling **`subscribe`** (and publishes **`source`** values your team defines).

### 7.2 How does the host know who sent a message?

Publishers set **`source`** on the message (`MessageBase`). That is **convention**, not proof — the library does **not** authenticate **`source`** (see §14).

### 7.3 How is the recipient chosen (remote B vs remote C vs host)?

Delivery uses **`target`** (optional) and each subscription’s **`subscriberId`**:

- If **`target`** is **omitted** → **broadcast** for that `messageName`: every subscriber to that topic receives it (subject to optional **`TopicRegistry`** rules).
- If **`target`** is set → only subscribers whose **`subscriberId`** equals **`target`** receive it.

Relevant logic in `bus.ts` (event detail is parsed with **`readBusMessageFromEvent`** — invalid or missing detail is ignored):

```379:389:mfe-platform-communication/src/core/bus.ts
      const listener: Listener = (event: Event) => {
        const detail = readBusMessageFromEvent(event);
        if (detail === null) {
          return;
        }
        if (detail.messageName !== messageName) {
          return;
        }
        if (detail.target !== undefined && detail.target !== subscriberId) {
          return;
        }
```

The **recipient** is whoever subscribed with that **`subscriberId`**. The host typically uses **`defaultSubscriberId: 'shell-host'`** (or aligns **`appId`** with the host subscriber); remote B uses **`subscribe(..., { subscriberId: 'remote-b' })`**. To reach only B, **`publish`** with **`target: 'remote-b'`**.

### 7.4 Can a remote read host id and remote list for `target`?

**Yes.** After resolving **`window.__MFE_BRIDGE__`** to an **`MfeBridgeHandle`**, read **`handle.appId`** (typical **`target`** for “message to shell”) and **`handle.remotes`** (expected remote ids the host configured). Set **`target`** accordingly when publishing. That list is whatever the host passed to **`provideHostBridge`** — keep it **in sync** with how each remote calls **`subscribe({ subscriberId: '...' })`**. If remotes are added or renamed at runtime, you still need an agreed contract (or shell-mediated messaging) beyond the static **`remotes`** array.

```13:22:mfe-platform-communication/src/core/host-bridge.ts
export interface MfeBridgeHandle {
  readonly protocolVersion: typeof MFE_BRIDGE_PROTOCOL_VERSION;
  readonly appId: string;
  readonly remotes: readonly string[];
  readonly stateSync?: StateSyncAttachOptions;
  readonly getBus: (token?: string) => Bus;
  readonly getSnapshot?: (stateKey: string) => unknown;
  tryPublish: (message: MessageBase, token?: string) => AckResult;
  dispose: () => void;
}
```

### 7.5 Summary

| Concern | Mechanism |
|---------|-----------|
| Who am I on the bus? | Strings you configure; not inferred from federation |
| Routing / recipient | **`message.target`** vs subscription **`subscriberId`** |
| Sender hint | **`message.source`** (conventional) |
| Discovering ids for targeting | **`window.__MFE_BRIDGE__.appId`** and **`.remotes`**, plus your own docs or dynamic contracts if remotes change at runtime |

---

## 8. `TopicRegistry`

`TopicRegistry` registers `TopicRegistration` per `messageName`. **`allowedSubscribers`** / **`allowedPublishers`** compare against the same conventional strings as **`subscribe({ subscriberId })`** and **`message.source`** (**§7**).

- `allowedPublishers` — if set, `message.source` must be listed (**`assertCanPublish`**; **no-op** when the topic is unknown)
- `allowedSubscribers` — if set, `subscribe`’s `subscriberId` must be listed (**`assertCanSubscribe`**, invoked at **`subscribe()`** time; **no-op** when the topic is unknown or `allowedSubscribers` is unset)
- `minMessageVersion` / `maxMessageVersion` — inclusive bounds on `message.messageVersion`

Throws `BusPolicyError` with codes `'unauthorized'` or `'incompatible-version'`.

### 8.1 Auto-registration from validators (0.3.0)

You no longer have to hand-list topics and version ranges. The registry can derive them from the same Zod `validators` map you pass to `createBus`:

- **`registry.registerFromValidators(validators)`** — for each `messageName` **not already registered**, adds a topic and infers `minMessageVersion` / `maxMessageVersion` from the schema's `messageVersion` field (a `z.literal(n)` → `min = max = n`; inclusive `.min()` / `.max()` number checks → those bounds). It **never overwrites** an explicit `register()` entry.
- **`TopicRegistry.fromValidators(validators)`** — static convenience that returns a new registry pre-populated this way.
- **`registry.getRegistration(messageName)`** — read back the effective `TopicRegistration` (useful in tests/diagnostics).
- **`createBus({ autoRegisterTopics: true })`** — wires this in automatically: it uses your `registry` if provided (else creates one) and calls `registerFromValidators(validators)`.

Version-range inference only works when `messageVersion` is expressed as a literal or inclusive numeric bound. Use the **`versionedMessageSchema(schema, version)`** helper to pin a topic schema to a literal version so auto-detection is meaningful:

```29:35:mfe-platform-communication/src/schemas/message-base.schema.ts
export function versionedMessageSchema<
  TShape extends z.ZodRawShape,
  TUnknown extends z.UnknownKeysParam,
  TCatchall extends z.ZodTypeAny,
>(schema: z.ZodObject<TShape, TUnknown, TCatchall>, version: number) {
  return schema.extend({ messageVersion: z.literal(version) });
}
```

**Note:** auto-registration only derives **version ranges** from schemas; **ACLs** (`allowedPublishers` / `allowedSubscribers`) cannot be inferred from Zod and must still be declared via explicit `register()` entries. Keep the manual registry when you need publisher/subscriber ACLs.

---

## 9. State synchronization (`attachStateSync` / `provideHostBridge` `stateSync`)

When `createHostBridge` receives `stateSync` with `enabled: true`, it calls `attachStateSync(bus, options)` which registers **`registerBeforeDeliver`**. For each incoming `kind === 'state'` message it updates an in-memory revision and snapshot map per `stateKey`. When **`enabled: false`**, `attachStateSync` returns a **no-op coordinator** (always `undefined` revision/snapshot).

**Hook behavior:** only messages that pass **`StateMessageSchema`** are applied; others are **silently skipped** (`parseStateMessage` returns `null`). Conflict failures **throw inside the hook**, which aborts publish — **subscribers never receive** rejected state messages.

**Operations**

- `replace` — set revision + payload snapshot (subject to conflict strategy)
- `patch` — **RFC 7396-style merge-patch** via `mergePatch`: recursive object merge; **`null` deletes** the key at that path; a **non-object** patch **replaces** the entire snapshot; then treated as synthetic `replace`. A **literal `null` value** cannot be stored via `patch` — use **`replace`** with `payload: null`.
- `remove` — delete key from maps (**no** conflict check)
- `reset` — revision `0`, snapshot removed (**no** conflict check)

**Conflict strategies** (`conflictStrategy`, default `'last-writer-wins'`) — evaluated on the **`replace`** path (including synthetic replace after **`patch`**):

- `'last-writer-wins'` — accept any revision
- `'reject-if-stale'` — throws `BusValidationError` (`code: 'delivery'`) if incoming `revision <=` current
- `'custom'` — `customConflict(ctx: StateSyncCustomContext) => 'accept' | 'reject'`; `'reject'` throws `BusValidationError` (`'state conflict rejected'`, `code: 'delivery'`). Context `payload` / snapshots are **`unknown`**; narrow in app code.

Coordinator exposes `getRevision(stateKey)`, `getSnapshot(stateKey)` → **`unknown`**, `dispose()` (unregisters the hook). Bridge **`getSnapshot`** delegates to the coordinator when **`stateSync`** is enabled. The handle also exposes a readonly copy of the **`stateSync`** options used at attach time (used by **`return-existing`** mismatch checks via `JSON.stringify`).

---

## 10. Angular host application

### 10.1 Providers

From `@lkovari/microfrontend-platform-communication/angular`:

- `BUS_TOKEN` — `InjectionToken<Bus>`
- `provideBus(options: CreateBusOptions): EnvironmentProviders`
- **`injectBus(): Bus`** — `inject(BUS_TOKEN)`; use in factories or components that need the raw **`Bus`** without `BusService`
- `HOST_BRIDGE_TOKEN` — `InjectionToken<MfeBridgeHandle>`
- `provideHostBridge(options): EnvironmentProviders` where `options` is `Omit<CreateHostBridgeOptions, 'bus' | 'appId'>` (you pass `remotes`, optional `stateSync`, `onConflict`, and **0.3.0** optional **`accessToken`**, forwarded to `createHostBridge`)
- `provideRemotePlatformBus(options?: { accessToken?: string }): EnvironmentProviders` — remote-only: provides **`BUS_TOKEN`** from **`window.__MFE_BRIDGE__.getBus(accessToken)`** (throws if not in browser, bridge missing/invalid, or token wrong when bridge is gated). The options type **`RemotePlatformBusOptions`** exists in source but is **not** re-exported from `@…/angular`.
- **`injectHostBridge(): MfeBridgeHandle`** — `inject(HOST_BRIDGE_TOKEN)`

`provideHostBridge`’s factory **`inject(BUS_TOKEN)`**, so **`provideBus` must be registered** and resolvable before the host bridge is created (list `provideBus` before `provideHostBridge` in `ApplicationConfig.providers`). Both **`provideBus`** and **`provideHostBridge`** register **`DestroyRef.onDestroy`** to call **`bus.dispose()`** / **`bridge.dispose()`**.

### 10.2 Services

- **`BusService`** (`providedIn: 'root'`) — requires `BUS_TOKEN`; else throws with guidance to call `provideBus` or `provideRemotePlatformBus`.
  - Exposes: `publish`, **`sendCommand`**, `request` (typed response needs third-arg Zod), `messages$(messageName, subscribeOptions?)` → **`Observable<MessageBase>`**, `observeAll$()`, `registerBeforeDeliver`, `dispose`
  - Does **not** expose: **`attemptPublish`**, direct **`subscribe`** (use `messages$` / `injectBus()` instead)
- **`HostBridgeService`** — requires `HOST_BRIDGE_TOKEN`; else throws with guidance to call `provideHostBridge`.
  - Exposes: **`tryPublish(message, token?)`**, **`getBus(token?)`**
  - Does **not** expose: **`getSnapshot`** — use **`injectHostBridge()`** / **`window.__MFE_BRIDGE__.getSnapshot`** when state sync is enabled

### 10.3 Suggested `app.config.ts` shape

Use one shared **`validators`** map for every `messageName` the shell and remotes may exchange. Host `appId` should match how you intend the host subscriber id to work (often the literal shell id, for example `shell-host`).

Register **narrow Zod** schemas for each topic (extend base message schemas).

Optional: pass `TopicRegistry` for ACLs, `registry` on `createBus` via `provideBus`.

### 10.4 Boot order and HMR

If `createHostBridge` runs twice with default `onConflict: 'throw'` (for example double bootstrap in dev), you get `HostBridgeError`. Use `'return-existing'` with stable options, or `'replace'` during development, intentionally disposing the old bus if needed.

### 10.5 Minimal Angular examples

**Host `ApplicationConfig`** — `provideBus` must appear **before** `provideHostBridge` in the `providers` array. The example uses an empty validator map plus `allowUnregisteredMessageNames` so the snippet stays small; production hosts should register real Zod schemas per `messageName` (see §4.3).

```typescript
import { ApplicationConfig } from '@angular/core';
import { provideBus, provideHostBridge } from '@lkovari/microfrontend-platform-communication/angular';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBus({
      appId: 'shell-host',
      defaultSubscriberId: 'shell-host',
      validators: {},
      allowUnregisteredMessageNames: true,
      dispatch: 'microtask',
    }),
    provideHostBridge({
      remotes: ['remote-orders', 'remote-profile'],
      onConflict: 'return-existing',
    }),
  ],
};
```

**Remote: resolve the shared bus** — prefer **`provideRemotePlatformBus()`** + **`injectBus()`** / **`BusService`** in the remote’s `ApplicationConfig`. Alternatively, inject or construct a small service that reads **`window.__MFE_BRIDGE__`** only in the browser and uses **`isValidMfeBridgeHandle`** from **`core`** before **`getBus()`**.

```typescript
import { Injectable, inject, PLATFORM_ID } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { isValidMfeBridgeHandle } from '@lkovari/microfrontend-platform-communication/core';
import type { Bus } from '@lkovari/microfrontend-platform-communication/core';

@Injectable({ providedIn: 'root' })
export class RemotePlatformBus {
  private readonly platformId = inject(PLATFORM_ID);

  getSharedBus(): Bus {
    if (!isPlatformBrowser(this.platformId)) {
      throw new Error('Shared platform bus is only available in the browser');
    }
    const handle = window.__MFE_BRIDGE__;
    if (!isValidMfeBridgeHandle(handle)) {
      throw new Error('Host bridge is not available or invalid');
    }
    return handle.getBus();
  }
}
```

Subscribe with **`{ subscriberId: 'remote-orders' }`** (or your remote id) when you need targeted delivery from the host (see §6 and §7).

### 10.6 Token-gated wiring (0.3.0, optional)

To gate bus access, the host generates a token (or reads a shared constant) and passes it to `provideHostBridge`; each remote forwards the same token through `provideRemotePlatformBus`.

```typescript
// Host ApplicationConfig
import { provideBus, provideHostBridge } from '@lkovari/microfrontend-platform-communication/angular';
import { generateAccessToken } from '@lkovari/microfrontend-platform-communication/core';

const ACCESS_TOKEN = generateAccessToken(); // or a shared build-time constant distributed out-of-band

export const appConfig = {
  providers: [
    provideBus({ appId: 'shell-host', validators: {}, allowUnregisteredMessageNames: true }),
    provideHostBridge({ remotes: ['remote-orders'], accessToken: ACCESS_TOKEN }),
  ],
};
```

```typescript
// Remote ApplicationConfig
import { provideRemotePlatformBus } from '@lkovari/microfrontend-platform-communication/angular';

export const remoteConfig = {
  providers: [
    provideRemotePlatformBus({ accessToken: ACCESS_TOKEN }),
  ],
};
```

A remote that omits or mismatches the token gets `HostBridgeError` (`'unauthorized'`) from `getBus(token)`, or an `unauthorized` `Nack` from `tryPublish(message, token)`. When the host does **not** configure `accessToken`, both calls work without a token (backward compatible). A shared `accessToken` constant typically lives in a contracts/model library that both host and remotes import, so it is defined once and distributed out-of-band rather than placed on `window`.

---

## 11. Angular remote applications

Remotes loaded into the **same** page runtime as the shell should **not** construct an isolated bus for cross-MFE traffic. Instead:

1. After shell bootstrap, read `window.__MFE_BRIDGE__`.
2. Prefer `isValidMfeBridgeHandle` before use.
3. Use **`provideRemotePlatformBus({ accessToken? })`** + **`injectBus()`**, or **`handle.getBus(token?)`** for `publish` / `subscribe` / `request` / `sendCommand`, **or** `tryPublish(message, token?)` if you must avoid throws (validation → `Nack`; dedupe → `Nack` with `errorCode: 'dedupe'`; missing/wrong token → `Nack` with `errorCode: 'unauthorized'`). Pass the host's `accessToken` only when the bridge is token-gated (§3.4, §10.6).

**`subscriberId` contract:** When calling `subscribe`, pass `{ subscriberId: '<remote-id>' }` where `<remote-id>` matches an entry in the host’s `remotes` array and matches what the host uses in `target` for directed messages.

**Validators:** The remote’s runtime uses the **same** `Bus` instance as the host; validation schemas are whatever the host configured when creating the bus. Remotes must send messages that satisfy those schemas (deploy **compatible** contract versions; use `messageVersion` + registry bounds for governance).

If a remote is a **standalone** deployment with no shell (dev server only), you may temporarily `provideBus` locally for local testing, understanding that this bus will not see production shell traffic.

For a concrete provider ordering and remote access pattern, see **§10.5**.

---

## 12. Request–response pattern (any consumer on shared bus)

1. Caller builds request message `req` with unique `messageId`.
2. Caller uses `bus.request(req, timeoutMs?, responseZod?)`.
3. Responder subscribes to the **request** `messageName` and, in handler, publishes a **response** message whose **`causationId` is exactly `req.messageId`** (see `RequestResponseCoordinator`).
4. Response `messageName` can differ from request’s; coordinator matches on **`causationId`** only.
5. Optional third argument validates the response with Zod; failure becomes `BusValidationError`.

**Not supported as completion signal:** response that only echoes `correlationId` without correct `causationId` (tests show timeout).

If the request’s **`publish`** leg is swallowed by **`onDispatchError`** (without **`failFastOnDispatchError`**), the **`request`** promise may still wait until **timeout** (§5.1). **Dedupe** on **`request`** rejects immediately with **`code: 'dedupe'`**.

**Commands vs queries (0.3.0):**

- For an **imperative command** that needs an acknowledgement (rather than a typed result), use **`bus.sendCommand(command)`** instead of `request`. It awaits any message with **`causationId === command.messageId`**, bounded by **`ackTimeoutMs`**, and resolves an **`Ack`** / **`Nack`** (never throws). The responder publishes an ack message setting `causationId` to the command's `messageId`.
- For **queries**, `request` now reads the query's own **`timeoutMs`** when you omit the explicit argument, and (without a Zod response validator) enforces **`expectedResult`** against the response `messageName`. Provide a response validator when you also need payload-level typing — it takes precedence over the `expectedResult` name check.

---

## 13. React and Vue (same bus semantics)

- **React** (`@lkovari/microfrontend-platform-communication/react`):
  - **`BusProvider`** — props are full **`CreateBusOptions`** plus `children`. Creates the bus once with **`useRef ??= createBus(opts)`** — **later prop changes are ignored** after the first render. **`useEffect` cleanup calls `bus.dispose()` on unmount** (0.3.2).
  - **`HostBridgeProvider`** — `remotes`, optional `stateSync`, `onConflict`, optional **`accessToken`**, `children`. Calls `useBus()` then `createHostBridge` in `useEffect`; **disposes the bridge on cleanup**. Effect deps: `bus`, `JSON.stringify(remotes)`, `stateSync`, `onConflict`, `accessToken`.
  - **`useSubscribe(messageName, handler, subscribeOptions?)`** — keeps the latest **`handler`** in a ref (stable subscription; inline handlers work after rerender). Resubscribes when `bus`, `messageName`, or `subscribeOptions.subscriberId` change.
  - **`usePublish()`** — returns a memoized `publish` callback.
  - **Remote wiring:** there is **no** React equivalent of **`provideRemotePlatformBus`**. Remotes use **`window.__MFE_BRIDGE__`** / **`getBus(token?)`** directly or a small app-specific wrapper.
- **Vue** (`@lkovari/microfrontend-platform-communication/vue`):
  - **`createBusPlugin(options)`** — must install first. Provides **`BusKey`**. **`app.onUnmount(() => bus.dispose())`** when `app.onUnmount` exists (0.3.2; feature-detected for peer `>=3.3.0`).
  - **`createHostBridgePlugin(options)`** — `Omit<CreateHostBridgeOptions, 'bus' | 'appId'>`; requires bus plugin. Provides **`HostBridgeKey`**. **Does not call `bridge.dispose()` on app unmount** (unlike the bus plugin and Angular `provideHostBridge`).
  - **`useSubscribe`** — subscribes in **`onMounted`**, unsubscribes in **`onUnmounted`** (no messages before mount).
  - **Remote wiring:** no Vue remote provider; use **`window.__MFE_BRIDGE__`** as for React.

Same **host vs remote** rules: one shared bus per page coordination layer. Non-Angular remotes in the same page still use **`window.__MFE_BRIDGE__`** / **`getBus()`** unless they are children of a React/Vue provider tree that already owns the bus.

---

## 14. Security and sensitivity

- Default policy **blocks** `sensitivity: 'restricted'` on the bus (`BusPolicyError` / Nack path).
- **Token-gated bridge (0.3.0):** an optional `accessToken` on the host bridge gates `getBus()` / `tryPublish()` so that merely holding a reference to `window.__MFE_BRIDGE__` is not enough to use the bus (§3.4). The token is closure-held and compared in constant time. This mitigates **trivial/random injection** only — it is not authentication of individual remotes.
- This library does **not** encrypt payloads, **does not** authenticate `source` strings, and **does not** sandbox remotes. Treat `source` / `subscriberId` as **convention**, not cryptographic proof. `accessToken` is a shared secret, not per-remote identity. Enforce real trust boundaries in the shell or backend.

---

## 15. Operational checklist for integrators

1. Install package + `zod`; configure TypeScript **`moduleResolution`** so `exports` resolve (see **§2.1**).
2. Define versioned **`messageName`** strings and Zod schemas; extend base schemas from this package.
3. Standardize bus participant strings (**`appId`**, **`defaultSubscriberId`**, **`subscriberId`**, **`source`**, **`target`**) independently of Module Federation remote names; keep **`provideHostBridge({ remotes })`** in sync with each remote’s **`subscribe({ subscriberId })`** (**§7**).
4. **Host:** `provideBus` + `provideHostBridge({ remotes: [...] })` in `ApplicationConfig`.
5. **Host:** subscribe with `subscriberId` matching shell identity; remotes subscribe with their remote ids.
6. **Remotes:** resolve `window.__MFE_BRIDGE__`, use `getBus()` or `tryPublish`; use **`handle.appId`** / **`handle.remotes`** when choosing **`target`** (**§7**).
7. Use **`target`** only when you need point-to-point delivery on a shared bus.
8. For request–response, wire **`causationId`** to the request’s **`messageId`**.
9. If you use **`onDispatchError`** on **`request`**, set **`failFastOnDispatchError: true`** unless you intentionally want timeout waiters for invalid requests (§5.1).
10. Dispose bridges and buses on teardown in tests or micro-frontend unload if you create them manually. Angular **`provideBus`** / **`provideHostBridge`** wire **`DestroyRef`** automatically; React **`BusProvider`** and Vue **`createBusPlugin`** dispose the bus on unmount (0.3.2). React **`HostBridgeProvider`** disposes the bridge on unmount; Vue **`createHostBridgePlugin`** does **not** — call **`bridge.dispose()`** manually if the app unmounts.
11. Run **`examples/`** workspace (`pnpm --filter examples …`) or read **`examples/README.md`** for host + remote federation smoke patterns.
12. Contract JSON snapshots live under **`mfe-platform-communication/contracts-snapshot/`** (CI **`contract-snapshot`** workflow); regenerate with **`pnpm --filter @lkovari/microfrontend-platform-communication export-schemas`** when schemas change.
13. **(0.3.0, optional)** To gate bus access, generate a host **`accessToken`** (`generateAccessToken()` or a shared out-of-band constant), pass it to `provideHostBridge` / `HostBridgeProvider` / `createHostBridgePlugin`, and present it from remotes via `provideRemotePlatformBus({ accessToken })` / `getBus(token)` / `tryPublish(message, token)` (§3.4, §10.6, §14).
14. **(0.3.0, optional)** Set **`autoRegisterTopics: true`** to derive topics + `messageVersion` ranges from your `validators`; use **`versionedMessageSchema(schema, version)`** to pin literal versions, and keep explicit `register()` entries for publisher/subscriber ACLs (§8.1). For commands needing acknowledgement use **`bus.sendCommand`**; for queries rely on schema **`timeoutMs`** / **`expectedResult`** (§5.1, §12).

---

## 16. Source map to repository layout

Monorepo layout (repository root):

- **`README.md`** — canonical human-facing overview (npm tarball ships **`dist`** + **`LICENSE`** only unless you add a package README for registry display)
- **`examples/`** — pnpm workspace: webpack MF **host** + **`remote-orders`**, federation e2e smoke (`examples/federation-e2e/smoke.mjs`)
- **`.github/workflows/`** — **`angular-matrix.yml`** (Angular 17/18/19 adapter tests), **`contract-snapshot.yml`** (schema snapshot drift), **`federation-e2e.yml`** (examples smoke)
- **`mfe-platform-communication/`** — publishable library

Published code is built from **`mfe-platform-communication/`**:

- `src/core/` — `bus.ts`, `bus-event.ts`, `host-bridge.ts`, `observability.ts`, `dispatcher.ts`, `registry.ts`, `policy.ts`, `dedupe.ts`, `request-response.ts`, `state-sync.ts`, `errors.ts`
- `src/contracts/` — Type exports
- `src/schemas/` — Zod exports; `scripts/export-schemas.mts` → `contracts-snapshot/*.json`
- `src/angular/` — Angular DI adapters (`provide-remote-platform-bus.ts`, …)
- `src/react/`, `src/vue/` — other framework adapters
- `test/` — behavioral specification (**125** tests): `bus.spec.ts`, `host-bridge.spec.ts`, `state-sync.spec.ts`, `dedupe.spec.ts`, `validation.spec.ts`, `registry.spec.ts`, `adapters.spec.ts` — see repository **`README.md`** § “Test list with purpose”

---

## 17. Quick symbol index (import paths)

| Need | Import from |
|------|----------------|
| `createBus`, `Bus`, `PublishOutcome`, `CreateBusOptions`, `Unsubscribe`, `BusSubscribeOptions` | `@lkovari/microfrontend-platform-communication/core` |
| `createHostBridge`, `MfeBridgeHandle`, `CreateHostBridgeOptions`, `HostBridgeConflictPolicy`, `generateAccessToken`, `isValidMfeBridgeHandle`, `MFE_BRIDGE_PROTOCOL_VERSION` | `@lkovari/microfrontend-platform-communication/core` |
| `TopicRegistry`, `TopicRegistration`, `attachStateSync`, `StateSyncCoordinator`, `ConflictStrategy` | `@lkovari/microfrontend-platform-communication/core` |
| `RequestResponseCoordinator`, `createDedupeGate`, `createMessageQueue`, `DispatchMode` | `@lkovari/microfrontend-platform-communication/core` (advanced / custom integrations) |
| `defaultSensitivityPolicy`, `composePolicies`, `ConsoleObservabilityAdapter`, `ObservabilityAdapter` | `@lkovari/microfrontend-platform-communication/core` |
| `BusPolicyError`, `BusValidationError`, `HostBridgeError`, `HostBridgeErrorCode` | `@lkovari/microfrontend-platform-communication/core` |
| Message types, `AckResult`, `BusErrorCode`, `Ack`, `Nack` | `@lkovari/microfrontend-platform-communication/contracts` |
| Zod schemas, `versionedMessageSchema` | `@lkovari/microfrontend-platform-communication/schemas` |
| All three above | `@lkovari/microfrontend-platform-communication` (root) |
| Angular providers, `injectBus`, `injectHostBridge`, `BusService`, `HostBridgeService`, tokens | `@lkovari/microfrontend-platform-communication/angular` |
| React adapters (`BusProvider`, `HostBridgeProvider`, `useBus`, `useSubscribe`, `usePublish`) | `@lkovari/microfrontend-platform-communication/react` |
| Vue plugins and composables | `@lkovari/microfrontend-platform-communication/vue` |

---

## 18. Tech Information

| Technology | Role | Website |
|------------|------|---------|
| WHATWG DOM Standard | Runtime bus backbone — `EventTarget`, `CustomEvent`, `Event` for in-process pub/sub messaging | [dom.spec.whatwg.org](https://dom.spec.whatwg.org/) |
| TypeScript | Primary language, strict mode, ES2022 target | [typescriptlang.org](https://www.typescriptlang.org/) |
| Zod | Runtime schema validation on the bus boundary | [zod.dev](https://zod.dev/) |
| tsup | Library bundler (ESM + CJS, dts, tree-shake) | [tsup.egoist.dev](https://tsup.egoist.dev/) |
| Vitest | Unit and integration test runner | [vitest.dev](https://vitest.dev/) |
| ESLint | Linting (flat config, typescript-eslint) | [eslint.org](https://eslint.org/) |
| Prettier | Code formatting | [prettier.io](https://prettier.io/) |
| pnpm | Package manager and workspace orchestration | [pnpm.io](https://pnpm.io/) |
| Node.js | Runtime (>=18.17.0) | [nodejs.org](https://nodejs.org/) |
| Angular | Framework adapter (peer >=17.0.0) | [angular.dev](https://angular.dev/) |
| React | Framework adapter (peer >=18.0.0) | [react.dev](https://react.dev/) |
| Vue | Framework adapter (peer >=3.3.0) | [vuejs.org](https://vuejs.org/) |
| RxJS | Observable integration for Angular BusService | [rxjs.dev](https://rxjs.dev/) |
| Webpack Module Federation | Examples workspace (host + remote demo) | [webpack.js.org](https://webpack.js.org/) |
| Playwright | E2E smoke tests for federation examples | [playwright.dev](https://playwright.dev/) |
| tsx | TypeScript execution for scripts | [tsx.is](https://tsx.is/) |
| rimraf | Cross-platform `rm -rf` for clean builds | [github.com/isaacs/rimraf](https://github.com/isaacs/rimraf) |
| jsdom | DOM environment for Vitest adapter tests | [github.com/jsdom/jsdom](https://github.com/jsdom/jsdom) |
| zod-to-json-schema | Contract snapshot export (Zod → JSON Schema) | [github.com/StefanTerdell/zod-to-json-schema](https://github.com/StefanTerdell/zod-to-json-schema) |
| npm | Public registry for package publishing | [npmjs.com](https://www.npmjs.com/) |

---

## 19. Appendix: Web Messaging Standards — WHATWG DOM vs W3C Web Messaging

Two web platform standards provide browser-native messaging primitives relevant to microfrontend communication. This project uses one of them; this section explains both, when each is practical, and why the choice was made.

### 19.1 WHATWG DOM Standard — `EventTarget` + `CustomEvent`

| | |
|--|--|
| Specification | [dom.spec.whatwg.org](https://dom.spec.whatwg.org/) |
| Maintained by | WHATWG (Apple, Google, Mozilla, Microsoft) |
| Status | Living Standard (continuously updated) |

**What it provides:**

`EventTarget` is a generic event dispatch interface. Any code in the same JavaScript realm can create a standalone `EventTarget`, register listeners with `addEventListener`, and dispatch events with `dispatchEvent`. `CustomEvent` extends `Event` with a typed `detail` property for carrying arbitrary data. `Event` is the base class checked during delivery.

**When practical to use:**

- All communicating participants share the same JavaScript realm (same page, same `window`, same thread)
- Module Federation, single-spa, or any loader that injects remote bundles into the host page at runtime
- You need zero-copy, synchronous or microtask delivery without serialization overhead
- Monorepo or polyrepo — repository layout is irrelevant as long as all code runs in one page

**Not practical when:**

- Remotes run in iframes (separate browsing context, separate `window`)
- Communication crosses Web Workers or Service Workers
- Cross-origin or cross-tab messaging is required

**Usage in this project:**

This is the messaging foundation of the library. The bus in `src/core/bus.ts` creates a standalone `EventTarget` as the event backbone. Every message is wrapped in a `CustomEvent<MessageBase>` with the typed payload in `detail`, then dispatched via `dispatchEvent`. Subscribers register via `addEventListener` and unregister via `removeEventListener`. The `Event` base class is used in `src/core/bus-event.ts` to guard event parsing. Additionally, `queueMicrotask` (from the HTML spec, aligned with WHATWG) is used in `src/core/dispatcher.ts` for async dispatch mode.

| API | Where used |
|-----|------------|
| `new EventTarget()` | `src/core/bus.ts` — single bus instance backbone |
| `new CustomEvent<MessageBase>(type, { detail })` | `src/core/bus.ts` — message envelope for dispatch |
| `target.addEventListener(type, listener)` | `src/core/bus.ts` — `subscribe()` and `observeAll()` |
| `target.removeEventListener(type, listener)` | `src/core/bus.ts` — `unsubscribe` callbacks and `dispose()` |
| `target.dispatchEvent(event)` | `src/core/bus.ts` — message delivery |
| `event instanceof CustomEvent` | `src/core/bus-event.ts` — event type guard |
| `queueMicrotask(fn)` | `src/core/dispatcher.ts` — microtask dispatch mode |
| `crypto.randomUUID()` | `src/core/host-bridge.ts` — message id generation |

### 19.2 W3C Web Messaging — `postMessage`, `MessageChannel`, `BroadcastChannel`

| | |
|--|--|
| Specification | [w3.org/TR/webmessaging](https://www.w3.org/TR/webmessaging/) |
| Maintained by | W3C |
| Status | W3C Recommendation |

**What it provides:**

`window.postMessage` sends a structured-cloneable message to another browsing context (iframe, popup, opener). `MessageChannel` creates a pair of entangled `MessagePort` objects for dedicated two-party communication. `BroadcastChannel` provides same-origin, multi-tab publish/subscribe.

**When practical to use:**

- Remotes are embedded in iframes (cross-context or cross-origin)
- Communication between browser tabs or windows on the same origin
- Host-to-Worker or Worker-to-Worker messaging via `MessagePort`
- Any scenario where participants do **not** share the same JavaScript realm

**Not practical when:**

- All participants share the same page runtime (adds unnecessary structured clone serialization overhead)
- You need to pass non-cloneable values (functions, class instances, `EventTarget` references)
- You need synchronous delivery (all `postMessage` variants are asynchronous)

**Why NOT used in this project:**

This library is designed for Module Federation microfrontends where all remotes are loaded into the **same page runtime** — they share one `window` and one JavaScript realm. Using `postMessage` or `MessageChannel` would introduce unnecessary structured clone serialization on every message, lose TypeScript type fidelity across the boundary, and add complexity (origin checks, port management) with no architectural benefit. No source file in this project references `postMessage`, `MessageChannel`, `MessagePort`, `BroadcastChannel`, or `MessageEvent`.

### 19.3 Comparison summary

| Concern | WHATWG DOM (`EventTarget` + `CustomEvent`) | W3C Web Messaging (`postMessage` / `MessageChannel`) |
|---------|---------------------------------------------|-------------------------------------------------------|
| Scope | Same JavaScript realm (same page, same thread) | Cross-origin, cross-window, cross-worker |
| Serialization | None — passes object references directly | Structured clone (deep copy, no functions) |
| Performance | Zero-copy, synchronous or microtask delivery | Structured clone overhead per message |
| Type safety | `CustomEvent<T>.detail` preserves typed objects | Loses type information through structured clone |
| Complexity | Minimal — browser-native, no setup | Origin checks, port management, channel lifecycle |
| iframe support | No — cannot cross browsing contexts | Yes — designed for cross-context communication |
| Used in this project | Yes — entire bus runtime | No — not needed for same-realm Module Federation |

---

This document, together with **`mfe-platform-communication/test/`**, **`examples/README.md`**, and the repository **`README.md`**, is sufficient to reproduce correct **Angular host** and **remote** wiring against **@lkovari/microfrontend-platform-communication@^0.3.2**.
