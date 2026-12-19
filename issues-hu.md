# @lkovari/microfrontend-platform-communication — Hibaaudit

> **Hatókör:** Full source audit of `mfe-platform-communication/src/` against project goals described in `README.md`.  
> **Auditált verzió:** 0.1.3  
> **Dátum:** 2026-04-27  
> **Súlyossági skála:** P0 Kritikus → P1 Magas → P2 Közepes → P3 Alacsony

---

## P0 — Kritikus

---

### C-01 · `onConflict` option silently dropped in all three framework adapters

**Probléma**  
All three framework adapters (`Angular`, `React`, `Vue`) accept an `onConflict` option through the `Omit<CreateHostBridgeOptions, 'bus' | 'appId'>` parameter, but none of them forward it to `createHostBridge`. The value is silently discarded and the default `'throw'` policy is always applied, regardless of what the consumer passes.

**Gyökérok**  
The factory bodies only spread `remotes` and conditionally `stateSync`. The `onConflict` key was simply never wired through.

**Érintett fájlok**

| File | Lines |
|------|-------|
| [src/angular/provide-host-bridge.ts](mfe-platform-communication/src/angular/provide-host-bridge.ts#L18-L23) | 18–23 |
| [src/react/HostBridgeProvider.tsx](mfe-platform-communication/src/react/HostBridgeProvider.tsx#L15-L20) | 15–20 |
| [src/vue/createHostBridgePlugin.ts](mfe-platform-communication/src/vue/createHostBridgePlugin.ts#L19-L24) | 19–24 |

**Concrete scenario**  
Host app calls `provideHostBridge({ remotes: [...], onConflict: 'return-existing' })` during an HMR cycle. Expected: reuse existing bridge. Actual: `'throw'` fires and the app crashes.

**Javítás**  
Add `...(options.onConflict ? { onConflict: options.onConflict } : {})` to every `createHostBridge({...})` call in all three adapters, or pass the full `options` spread minus the omitted keys.

```typescript
// provide-host-bridge.ts (same pattern for React and Vue)
return createHostBridge({
  appId: bus.appId,
  bus,
  remotes: options.remotes,
  ...(options.stateSync   ? { stateSync:   options.stateSync   } : {}),
  ...(options.onConflict  ? { onConflict:  options.onConflict  } : {}),
});
```

---

### C-02 · `request()` keying mismatch — waits on `messageId`, resolves on `causationId`

**Probléma**  
`bus.request()` registers a pending response using `message.messageId` as the lookup key, but `RequestResponseCoordinator.tryResolve()` matches incoming messages by `incoming.causationId`. These are different fields. The entire request-response mechanism only works if callers implicitly set `response.causationId === request.messageId` — an undocumented, unenforced convention.

**Gyökérok**  
`waitForResponse(message.messageId, ...)` and `tryResolve(incoming)` use `incoming.causationId` as the lookup key. The naming is not the same field (`messageId` vs `causationId`), yet both sides treat the value as matching keys. If a responder sets `causationId` incorrectly, or omits it, `request()` times out silently with no diagnostic.

**Érintett fájlok**

| File | Lines |
|------|-------|
| [src/core/bus.ts](mfe-platform-communication/src/core/bus.ts#L175-L183) | 175–183 |
| [src/core/request-response.ts](mfe-platform-communication/src/core/request-response.ts#L27-L38) | 27–38 |

**Javítás options**  
- Document the contract explicitly at both call sites AND in README: "the response message must set `causationId` to the request's `messageId`."  
- Add a runtime guard in `request()` that validates the response's `causationId` equals the request's `messageId` before resolving, and throws with a diagnostic if not.  
- Consider a dedicated `correlationId`-based pairing that is set automatically by the bus rather than relying on caller convention.

---

## P1 — Magas

---

### H-01 · React `HostBridgeProvider` re-creates bridge on every render with inline `remotes`

**Probléma**  
`useEffect` depends on `props.remotes` (line 25), but `props.remotes` is compared by **reference** in React's dependency diffing. When the parent renders `<HostBridgeProvider remotes={['remote-a']}>`, a brand-new array is allocated on every render cycle. Every render tears down `window.__MFE_BRIDGE__` (via `dispose()`) and creates a new one. Any remote that already obtained a bridge reference now holds a stale, disposed handle.

**Gyökérok**  
React `useEffect` uses `Object.is()` for dependency comparison. Arrays are not deep-compared. There is no memoization or referential stability guarantee at the call site.

**Affected file**

| File | Lines |
|------|-------|
| [src/react/HostBridgeProvider.tsx](mfe-platform-communication/src/react/HostBridgeProvider.tsx#L14-L25) | 14–25 |

**Javítás**  
Replace the `props.remotes` dependency with a stable serialized key, or use a `useRef` + explicit comparison:

```typescript
const remotesKey = props.remotes.join(',');
useEffect(() => {
  bridgeRef.current = createHostBridge({ ... });
  return () => { bridgeRef.current?.dispose(); bridgeRef.current = null; };
}, [bus, remotesKey, props.stateSync]);
```

---

### H-02 · React `useSubscribe` causes infinite re-subscription with inline handlers

**Probléma**  
The `useEffect` dependency array (line 18) includes `handler` directly. When callers pass an inline arrow function — the standard pattern — a new function reference is created on every render, the effect re-runs, the previous subscription is torn down via `off()`, and a new one is created. During the brief gap between `off()` and the new `subscribe()`, messages may be lost.

**Gyökérok**  
React `useEffect` re-runs when any dependency changes by reference. An inline handler `(msg) => doSomething(msg)` is a new object on every render.

**Affected file**

| File | Lines |
|------|-------|
| [src/react/useSubscribe.ts](mfe-platform-communication/src/react/useSubscribe.ts#L6-L19) | 6–19 |

**Javítás**  
Use a `useRef` to hold the latest handler and subscribe once per `messageName` change:

```typescript
export function useSubscribe<M extends MessageBase>(
  messageName: string,
  handler: (message: M) => void | Promise<void>,
  subscribeOptions?: BusSubscribeOptions,
): void {
  const bus = useBus();
  const handlerRef = useRef(handler);
  handlerRef.current = handler;               // always up-to-date, stable ref

  useEffect(() => {
    const off = bus.subscribe<M>(
      messageName,
      (m) => handlerRef.current(m),           // stable wrapper
      subscribeOptions,
    );
    return () => { off(); };
  }, [bus, messageName, subscribeOptions?.subscriberId]);
}
```

---

### H-03 · `BusService` (`providedIn: 'root'`) throws unguided `NullInjectorError` without `provideBus()`

**Probléma**  
`BusService` is decorated with `@Injectable({ providedIn: 'root' })`, meaning Angular will instantiate it anywhere it is injected. However, it immediately injects `BUS_TOKEN` (line 9), which is only present if `provideBus()` was called in the application providers. If it wasn't, Angular throws a generic `NullInjectorError: No provider for InjectionToken` with no hint about how to fix it.

**Gyökérok**  
`providedIn: 'root'` and a hard `inject(BUS_TOKEN)` dependency are in tension. The service is globally "available" but actually depends on a token that must be explicitly provided.

**Affected file**

| File | Lines |
|------|-------|
| [src/angular/bus.service.ts](mfe-platform-communication/src/angular/bus.service.ts#L7-L9) | 7–9 |

**Javítás options**  
- Remove `providedIn: 'root'` and require consumers to add `BusService` to providers alongside `provideBus()` — more explicit.  
- Or keep `providedIn: 'root'` but use `inject(BUS_TOKEN, { optional: true })` and throw a human-readable error in the constructor: `"Call provideBus() in your application providers before injecting BusService."`. Same applies to `HostBridgeService`.

---

### H-04 · Zod schemas and TypeScript contracts are maintained separately with no drift detection

**Probléma**  
Each of the five message kinds has both a TypeScript `interface` (in `src/contracts/`) and a Zod `Schema` (in `src/schemas/`). These are completely decoupled: there is no compile-time assertion that the inferred Zod type matches the TypeScript interface. A change to one does not require a change to the other; the drift is invisible until runtime.

**Gyökérok**  
Library author chose to keep hand-written TS interfaces separate from Zod schemas. No type-level bridge (e.g., `satisfies`, `extends` assertions, or `z.infer<>` assignment checks) exists between them.

**Érintett fájlok**

| File | Lines |
|------|-------|
| [src/contracts/event-message.ts](mfe-platform-communication/src/contracts/event-message.ts) | all |
| [src/schemas/event-message.schema.ts](mfe-platform-communication/src/schemas/event-message.schema.ts) | all |
| *(same pattern for command, query, state, user-context)* | |

**Javítás**  
Add a compile-time consistency assertion in each schema file:

```typescript
// event-message.schema.ts
import type { EventMessage } from '../contracts/event-message.js';
type _Check = z.infer<typeof EventMessageSchema> extends EventMessage ? true : false;
const _assert: _Check = true;
```

Or derive the interface from Zod directly:
```typescript
export type EventMessage<TPayload = unknown> = Omit<z.infer<typeof EventMessageSchema>, 'payload'> & { payload: TPayload };
```

---

## P2 — Közepes

---

### M-01 · `withGeneratedIds` uses `||` truthy check instead of `??` nullish check

**Probléma**  
In `host-bridge.ts` lines 38–40, the `||` operator is used to fall back to a generated UUID. Because `||` short-circuits on any falsy value, an empty string `""` passed as `messageId` or `correlationId` would be silently replaced by a new UUID. The TypeScript contract defines these as `string` (not `string | null | undefined`), so a falsy-but-valid string represents a programming error that should be loud, not silently fixed.

**Gyökérok**  
Defensive JavaScript idiom `x || default` used where `x ?? default` is the correct choice for strict-mode TypeScript with non-nullable fields.

**Affected file**

| File | Lines |
|------|-------|
| [src/core/host-bridge.ts](mfe-platform-communication/src/core/host-bridge.ts#L35-L42) | 35–42 |

**Javítás**  
```typescript
function withGeneratedIds(message: MessageBase): MessageBase {
  return {
    ...message,
    messageId:      message.messageId      ?? crypto.randomUUID(),
    correlationId:  message.correlationId  ?? crypto.randomUUID(),
    occurredAtUtc:  message.occurredAtUtc  ?? new Dátum().toISOString(),
  };
}
```

---

### M-02 · `QueryMessage._TResult` phantom type is never enforced

**Probléma**  
`QueryMessage<TPayload, _TResult>` (line 3 of `query-message.ts`) carries a `_TResult` generic that represents the expected response type. However, `_TResult` is not used in the struct fields, not validated by any Zod schema, and not matched by the bus router. Two queries with the same `queryName` but different `_TResult` types are indistinguishable at runtime — a `QueryMessage<Filter, User[]>` and `QueryMessage<Filter, Product[]>` are the same object.

**Gyökérok**  
Phantom type added for intent-documentation purposes but with no enforcement mechanism at the bus or schema level.

**Affected file**

| File | Lines |
|------|-------|
| [src/contracts/query-message.ts](mfe-platform-communication/src/contracts/query-message.ts#L3) | 3 |

**Javítás options**  
- Remove `_TResult` if it cannot be enforced, and document it as a caller-side convention.  
- Or encode it in the `expectedResult` string field: `expectedResult: TResult extends string ? TResult : string` and validate in the Zod schema.  
- Or enforce via the `request<TReq, TRes>()` generic pairing — callers must specify both request and response types at the call site.

---

### M-03 · `UserContextSchema.avatarUrl` missing URL format validation

**Probléma**  
`avatarUrl: z.string().optional()` accepts any string including `"not-a-url"`, `""`, or `"javascript:alert(1)"`. The field is named and documented as a URL; its only intended values are valid URLs.

**Gyökérok**  
Missing `.url()` validator on the Zod schema field.

**Affected file**

| File | Lines |
|------|-------|
| [src/schemas/user-context-message.schema.ts](mfe-platform-communication/src/schemas/user-context-message.schema.ts#L8) | 8 |

**Javítás**  
```typescript
avatarUrl: z.string().url().optional(),
```

---

### M-04 · `AckResult` from `tryPublish` is semantically misleading (`ok: true` ≠ delivered)

**Probléma**  
`tryPublish` in `host-bridge.ts` returns `{ ok: true, correlationId, receivedAtUtc }` synchronously (lines 228–231) immediately after calling `bus.publish()`. However, with the default `'microtask'` dispatch mode, the message has only been *queued* — actual delivery to subscribers has not happened yet. Consumers reading `AckResult.ok === true` reasonably believe the message was delivered; it was not.

**Gyökérok**  
`AckResult` was designed for synchronous validation feedback (policy errors, validation rejections), not for delivery confirmation. The naming `ok: true` implies a stronger guarantee than what the library provides.

**Affected file**

| File | Lines |
|------|-------|
| [src/core/host-bridge.ts](mfe-platform-communication/src/core/host-bridge.ts#L220-L235) | 220–235 |

**Javítás**  
Rename the `ok: true` response to `accepted: true` and add documentation clarifying: "A successful `AckResult` indicates the message passed validation and was accepted for delivery; it does not guarantee subscriber receipt." Update the `Ack` interface in `envelopes.ts` accordingly.

---

### M-05 · State `patch` operation performs **shallow** merge — undocumented

**Probléma**  
`applyPatch` in `state-sync.ts` merges state using `{ ...prev, ...incoming.payload }` (line 74). This is a single-level spread. If the existing state contains a nested object like `{ user: { name: 'Alice', age: 30 } }` and the patch contains `{ user: { age: 31 } }`, the result will be `{ user: { age: 31 } }` — the `name` field is lost. This behavior is not documented in README or EXAMPLE-USAGE.md.

**Gyökérok**  
Intentionally simple merge, but the documentation does not warn consumers that nested object keys are completely replaced.

**Affected file**

| File | Lines |
|------|-------|
| [src/core/state-sync.ts](mfe-platform-communication/src/core/state-sync.ts#L72-L81) | 72–81 |

**Javítás options**  
- Document clearly: "patch uses shallow merge — nested objects are replaced, not recursively merged."  
- Or implement RFC 7396 JSON Merge Patch semantics for a true deep-patch operation.

---

### M-06 · Sync dispatch mode causes unbounded call-stack depth under re-entrant publish

**Probléma**  
In `'sync'` dispatch mode, `createMessageQueue` calls `runFlush()` synchronously inside `enqueue()`. If a subscriber receives a message and publishes a new message (triggering another `enqueue`→`runFlush` call), the call stack grows by one frame per message in the chain. There is no depth limit or guard against stack overflow in long reactive chains.

**Gyökérok**  
`runFlush()` sets `flushScheduled = false` before processing, so a nested `enqueue()` from within a subscriber triggers a new synchronous `runFlush()` invocation rather than appending to the current flush pass.

**Affected file**

| File | Lines |
|------|-------|
| [src/core/dispatcher.ts](mfe-platform-communication/src/core/dispatcher.ts#L14-L27) | 14–27 |

**Javítás**  
Add a re-entrancy guard: if `runFlush` is already executing, do not recursively call it — let the existing loop pick up the newly queued task on its next iteration:

```typescript
let flushing = false;

function runFlush(): void {
  if (flushing) return;
  flushing = true;
  flushScheduled = false;
  while (pending.length > 0) {
    const next = pending.shift();
    if (next) next();
  }
  flushing = false;
}
```

---

### M-07 · Vue `useSubscribe` subscribes during component setup, not `onMounted`

**Probléma**  
`bus.subscribe()` is called immediately in the composable body (line 5 of `vue/useSubscribe.ts`), during the component's `setup()` phase. If the component's `setup()` throws an error later, or the component is created speculatively but never mounted, `onUnmounted` may never fire. The subscription leaks.

**Gyökérok**  
Vue's `onUnmounted` is only guaranteed to run for components that completed mounting. Subscriptions registered during `setup()` before `onMounted` can be orphaned.

**Affected file**

| File | Lines |
|------|-------|
| [src/vue/useSubscribe.ts](mfe-platform-communication/src/vue/useSubscribe.ts#L5-L10) | 5–10 |

**Javítás**  
Wrap the subscription in `onMounted` / `onUnmounted` pair:

```typescript
import { onMounted, onUnmounted } from 'vue';

export function useSubscribe<M extends MessageBase>(...): void {
  const bus = useBus();
  let off: (() => void) | undefined;
  onMounted(() => {
    off = bus.subscribe<M>(messageName, handler, subscribeOptions);
  });
  onUnmounted(() => { off?.(); });
}
```

---

### M-08 · `HostBridgeService.getBus()` missing return type annotation

**Probléma**  
`getBus()` in `host-bridge.service.ts` (line 14) has no explicit return type. TypeScript infers `Bus` correctly today, but the absence of an explicit annotation means the type is fragile — if `MfeBridgeHandle.getBus` return type changes upstream, this method silently changes type too.

**Affected file**

| File | Lines |
|------|-------|
| [src/angular/host-bridge.service.ts](mfe-platform-communication/src/angular/host-bridge.service.ts#L14-L16) | 14–16 |

**Javítás**  
```typescript
getBus(): Bus {
  return this.bridge.getBus();
}
```

---

## P3 — Alacsony

---

### L-01 · `provideBus()` and `provideHostBridge()` missing explicit return type

**Probléma**  
Both Angular provider factory functions omit the `EnvironmentProviders` return type annotation, reducing discoverability and IDE experience.

**Érintett fájlok**

| File | Lines |
|------|-------|
| [src/angular/provide-bus.ts](mfe-platform-communication/src/angular/provide-bus.ts#L10) | 10 |
| [src/angular/provide-host-bridge.ts](mfe-platform-communication/src/angular/provide-host-bridge.ts#L10) | 10 |

**Javítás**  
```typescript
import type { EnvironmentProviders } from '@angular/core';

export function provideBus(options: CreateBusOptions): EnvironmentProviders { ... }
export function provideHostBridge(options: Omit<...>): EnvironmentProviders { ... }
```

---

### L-02 · TTL feature (`messageTtlMs`) has no dedicated tests

**Probléma**  
`assertIsoWithinTtl` in `bus.ts` (lines 56–64) handles message expiry, NaN timestamps, and future-dated messages. None of these branches appear in any test file. Edge cases (exactly-at-TTL-boundary, NaN from a non-ISO string, negative TTL) are entirely unexercised.

**Érintett fájlok**

| File | Lines |
|------|-------|
| [src/core/bus.ts](mfe-platform-communication/src/core/bus.ts#L56-L64) | 56–64 |
| `test/bus.spec.ts` | missing TTL section |

**Javítás**  
Add a `describe('TTL')` block in `test/bus.spec.ts` covering: expired message throws, message within TTL passes, NaN `occurredAtUtc` throws, and future timestamp (negative age) does not throw.

---

### L-03 · Main barrel `src/index.ts` inconsistently excludes React and Vue adapters

**Probléma**  
`src/index.ts` re-exports `./angular/index.js` but not `./react` or `./vue`. While all adapters are accessible via subpath imports (`@lkovari/.../react`), the asymmetry creates confusion: Angular consumers get `BusService` from the root import, React/Vue consumers must know to use the subpath.

**Affected file**

| File | Lines |
|------|-------|
| [src/index.ts](mfe-platform-communication/src/index.ts) | 1–4 |

**Javítás options**  
- Remove the Angular adapter from the root barrel as well (cleanest — force all frameworks to use subpath imports).  
- Or add React and Vue to the root barrel (risks bundler tree-shaking failure for consumers who don't use those frameworks).

---

### L-04 · `validationDescriptor` Zod schema typed as `z.unknown()` instead of matching the contract

**Probléma**  
`MessageBaseSchema` uses `validationDescriptor: z.unknown().optional()` while the corresponding `ValidationDescriptor` interface defines structured fields (`required`, `min`, `max`). The schema forgoes all validation of this field.

**Affected file**

| File | Lines |
|------|-------|
| [src/schemas/message-base.schema.ts](mfe-platform-communication/src/schemas/message-base.schema.ts#L18) | 18 |

**Javítás**  
```typescript
const ValidationDescriptorSchema = z.object({
  required: z.array(z.string()).optional(),
  min: z.record(z.number()).optional(),
  max: z.record(z.number()).optional(),
}).strict().optional();
```

---

### L-05 · `request()` response cast `as TRes` is unchecked

**Probléma**  
`bus.ts:182` casts the resolved `MessageBase` to `TRes` without any runtime validation. A responder could publish any `MessageBase`-compatible message as a "response" and the caller's `TRes` assumption would be wrong at runtime with no error.

**Affected file**

| File | Lines |
|------|-------|
| [src/core/bus.ts](mfe-platform-communication/src/core/bus.ts#L182) | 182 |

**Javítás**  
Accept an optional `responseValidator: ZodTypeAny` parameter in `request()`, parse the result before returning, and throw `BusValidationError` with code `'validation'` on failure.

---

### L-06 · Dev dependencies pin Angular to v17 only

**Probléma**  
`package.json` dev dependency `@angular/core: ^17.3.0` means the test suite only exercises Angular 17 compatibility. The library claims `>=17.0.0` peer support including Angular 18 and 19, but those are untested.

**Affected file**

| File | Lines |
|------|-------|
| [package.json](mfe-platform-communication/package.json#L93-L94) | 93–94 |

**Javítás**  
Add a CI matrix job that installs `@angular/core@18` and `@angular/core@19` and runs the full test suite for each.

---

## Összegző táblázat

| ID | Severity | File(s) | Short title |
|----|----------|---------|-------------|
| C-01 | **P0 Critical** | provide-host-bridge.ts, HostBridgeProvider.tsx, createHostBridgePlugin.ts | `onConflict` silently dropped in all adapters |
| C-02 | **P0 Critical** | bus.ts, request-response.ts | `request()` / `tryResolve()` keying mismatch |
| H-01 | **P1 High** | HostBridgeProvider.tsx | Bridge re-created every render with inline `remotes` |
| H-02 | **P1 High** | useSubscribe.ts (React) | Infinite re-subscription with inline handler |
| H-03 | **P1 High** | bus.service.ts | `BusService` throws unguided error without `provideBus()` |
| H-04 | **P1 High** | contracts/ + schemas/ | Schema–contract drift undetected at compile time |
| M-01 | **P2 Medium** | host-bridge.ts | `\|\|` truthy check replaces empty-string required fields |
| M-02 | **P2 Medium** | query-message.ts | `_TResult` phantom type never enforced |
| M-03 | **P2 Medium** | user-context-message.schema.ts | `avatarUrl` missing URL validation |
| M-04 | **P2 Medium** | host-bridge.ts | `AckResult ok:true` does not mean delivered |
| M-05 | **P2 Medium** | state-sync.ts | `patch` is shallow merge — undocumented |
| M-06 | **P2 Medium** | dispatcher.ts | Sync mode: unbounded call stack on re-entrant publish |
| M-07 | **P2 Medium** | vue/useSubscribe.ts | Subscription in `setup()` may leak if component never mounts |
| M-08 | **P2 Medium** | host-bridge.service.ts | `getBus()` missing return type |
| L-01 | **P3 Low** | provide-bus.ts, provide-host-bridge.ts | Missing `EnvironmentProviders` return type |
| L-02 | **P3 Low** | bus.ts + test/bus.spec.ts | TTL feature untested |
| L-03 | **P3 Low** | src/index.ts | Root barrel inconsistently excludes React and Vue |
| L-04 | **P3 Low** | message-base.schema.ts | `validationDescriptor` typed as `z.unknown()` |
| L-05 | **P3 Low** | bus.ts | `request()` casts response as `TRes` without validation |
| L-06 | **P3 Low** | package.json | Angular devDep pinned to v17 only |