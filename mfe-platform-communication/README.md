# @lkovari/microfrontend-platform-communication

**Status:** Proof of Concept (`0.x`). Production readiness is tracked in an RFC. Target production release: `1.0.0` when my internal checklist items are complete.

The publishable package lives in [`mfe-platform-communication/`](mfe-platform-communication/) as `@lkovari/microfrontend-platform-communication` ([npm](https://www.npmjs.com/package/@lkovari/microfrontend-platform-communication)).

This library is a framework-agnostic solution for messaging between microfrontends (Angular, React, Vue).
It uses a host-orchestrated communication model. The default runtime bus is based on browser EventTarget and CustomEvent,
wrapped with a typed API. An optional transport layer connects same-origin or cross-origin iframes without changing that bus API.
Contracts are TypeScript types; validation is done by Zod on the bus boundary.

## Features

Framework-agnostic, host-mediated messaging for native-federated microfrontends (Angular, React, Vue). Core capabilities:

- **Typed message bus** — single shared bus over the browser `EventTarget` / `CustomEvent`, wrapped in a typed publish/subscribe API.
- **Host-mediated routing** — the host owns routing (`target` vs broadcast); remotes never talk directly to each other.
- **Zod validation at the boundary** — every message is validated against its schema on publish; `validationDescriptor` validates shape only (field rules are tooling metadata).
- **Dedupe, TTL, correlation** — duplicate `messageId` drop, message expiry, and `correlationId` / `causationId` tracking. `attemptPublish` / bridge `tryPublish` return explicit `Nack`s (including `errorCode: 'dedupe'`).
- **Request/response** — `bus.request()` correlates a response to its request by `causationId`; the responder **must** set `response.causationId === request.messageId` (the bus enforces this at runtime and rejects mismatches). `failFastOnDispatchError` avoids the silent 5s timeout when `onDispatchError` swallows publish errors.
- **Observability hooks** — optional `ObservabilityAdapter` (+ `ConsoleObservabilityAdapter`) for publish/deliver/error/timeout.
- **TopicRegistry ACL + versioning** — per-`messageName` `allowedPublishers` / `allowedSubscribers` and `min`/`maxMessageVersion`.
- **State sync** — host-owned shared state with revisions and `replace` / `patch` / `remove` / `reset` operations, plus `getSnapshot()` for late-joining remotes.
- **Framework adapters** — first-class Angular / React / Vue entry points.
- **Contract snapshots** — `contracts-snapshot/` committed; CI fails on uncommitted schema drift.
- **Optional multi-origin transport** — default path stays in-process `EventTarget`. Explicit `SameOrigin` uses the parent bridge. Explicit `CrossOrigin` uses `postMessage` with structured clone and fail-closed origin/source/token/schema checks. See [Multi-origin transport](#multi-origin-transport).

### Token-gated bridge access (security)

The host can pass an unguessable `accessToken` (128-bit CSPRNG hex from `generateAccessToken()`) to `createHostBridge`; remotes must present it via `getBus(token)` / `tryPublish(message, token)` before using the bus. The token is held only in a closure (never a readable property on `window.__MFE_BRIDGE__`), so holding a reference to the global handle is no longer enough to inject messages. A wrong or missing token throws a `HostBridgeError` (`'unauthorized'`) or returns an `unauthorized` `Nack`. Forwarded through all adapters: `provideRemotePlatformBus({ accessToken })`, `provideHostBridge`, `HostBridgeService`, React `HostBridgeProvider`, Vue `createHostBridgePlugin`. Gating is opt-in and backward compatible.

### Kind-aware runtime behavior

The bus now acts on kind-specific fields instead of treating `kind` as a pure convention. `bus.request()` falls back to the query message's `timeoutMs` when no explicit timeout is given and enforces the response `messageName` against `expectedResult`. New `bus.sendCommand(command): Promise<AckResult>` publishes a command and awaits an acknowledgement (`causationId === command.messageId`) bounded by `ackTimeoutMs`, resolving an `Ack` or a timeout `Nack`. Exposed via Angular `BusService.sendCommand`.

### Registry auto-registration

`TopicRegistry.registerFromValidators()` / static `fromValidators()` / `getRegistration()` derive topics and version ranges directly from the Zod validators — reading a literal or inclusive min/max `messageVersion` — so they no longer need to be hand-listed; explicit `register()` entries always win. The `versionedMessageSchema(schema, version)` helper pins `messageVersion` to a literal, and `createBus({ autoRegisterTopics: true })` wires it in.

## Topology

Microfrontends (remotes) do not communicate directly with each other.
All messages flow through the Host (Shell Bus).

```mermaid
graph LR
    RemoteA["Remote A"] -->|"typed messages"| HostBus
    RemoteB["Remote B"] -->|"typed messages"| HostBus
    RemoteC["Remote C"] -->|"typed messages"| HostBus
    HostBus -->|"host to remote"| RemoteA
    HostBus -->|"host to remote"| RemoteB
    HostBus -->|"host to remote"| RemoteC
    HostBus -->|"optional"| Backend["Backend / BFF (e.g. NestJS)"]
    subgraph HostBus ["Host / Shell Bus"]
        Bridge["Host Bridge (token-gated)"]
        Policy["Policy + TopicRegistry"]
        StateSync["State sync"]
    end
```

- Remotes publish typed messages to the Host Bus.
- Remote-to-remote communication also goes via the Host (no direct remote-to-remote).
- The Host fans messages back out to the subscribed remotes.
- The Host may also connect to a Backend / BFF (optional, e.g. NestJS).

On the default path, one shared bus instance exists, exposed via `window.__MFE_BRIDGE__`.

Important:
- Remote-to-remote communication also go via Host
- Separate createBus() instances cannot see each other events unless an explicit transport connects them — see [Multi-origin transport](#multi-origin-transport)

## Architecture

### Package Layer Overview

```mermaid
graph TB
    subgraph External["External — WHATWG DOM Standard"]
        ET["EventTarget"]
        CE["CustomEvent&lt;MessageBase&gt;"]
        EV["Event"]
        QM["queueMicrotask()"]
        CR["crypto.randomUUID()"]
    end

    subgraph Contracts["Contracts & Schemas"]
        MB["MessageBase"]
        EM["EventMessage"]
        CM["CommandMessage"]
        QMsg["QueryMessage"]
        SM["StateMessage"]
        UCM["UserContextMessage"]
        ENV["Ack / Nack / AckResult"]
        ZS["Zod Schemas"]

        MB --- EM
        MB --- CM
        MB --- QMsg
        MB --- SM
        MB --- UCM
        ZS -.->|validates| MB
    end

    subgraph Core["Core Engine"]
        Bus["createBus()"]
        HB["createHostBridge()"]
        Disp["MessageQueue<br/>sync | microtask"]
        Ded["DedupeGate"]
        Pol["Policy<br/>defaultSensitivityPolicy<br/>composePolicies"]
        Reg["TopicRegistry<br/>allowedPublishers<br/>allowedSubscribers"]
        RR["RequestResponseCoordinator"]
        SS["StateSyncCoordinator<br/>replace | patch | remove | reset"]
        Obs["ObservabilityAdapter"]
        BEV["readBusMessageFromEvent()"]

        Bus --> Disp
        Bus --> Ded
        Bus --> Pol
        Bus --> Reg
        Bus --> RR
        Bus --> BEV
        HB --> Bus
        HB --> SS
        TxBus --> Bus
    end

    subgraph Transport["Transport — optional, src/transport"]
        SameTx["SameOriginTransport<br/>parent.tryPublish / observeAll"]
        CrossTx["CrossOriginTransport<br/>postMessage + structured clone"]
        SwitchTx["SwitchableTransport<br/>switchTo"]
        TxBus["createTransportBus"]
        SwitchTx --> SameTx
        SwitchTx --> CrossTx
        TxBus --> SwitchTx
    end

    subgraph Adapters["Framework Adapters"]
        subgraph NG["Angular"]
            NGP["provideBus()<br/>provideHostBridge()"]
            NGS["BusService<br/>HostBridgeService"]
            NGR["provideRemotePlatformBus()"]
        end
        subgraph RC["React"]
            RCP["BusProvider<br/>HostBridgeProvider"]
            RCH["useBus()<br/>useSubscribe()<br/>usePublish()"]
        end
        subgraph VU["Vue"]
            VUP["createBusPlugin()<br/>createHostBridgePlugin()"]
            VUH["useBus()<br/>useSubscribe()"]
        end
    end

    NGP --> Bus
    NGP --> HB
    NGS --> Bus
    NGR -->|"window.__MFE_BRIDGE__.getBus()"| HB
    RCP --> Bus
    RCP --> HB
    RCH --> Bus
    VUP --> Bus
    VUP --> HB
    VUH --> Bus

    Bus --> ET
    Bus --> CE
    Bus --> EV
    Disp --> QM
    HB --> CR
    BEV --> CE
    Obs -.->|hooks| Bus

    ZS -->|"safeParse on publish"| Bus
    MB -->|"typed envelope"| Bus
    ENV -->|"tryPublish result"| HB

    style External fill:#fce4ec,stroke:#c62828,color:#000
    style Contracts fill:#e3f2fd,stroke:#1565c0,color:#000
    style Core fill:#e8f5e9,stroke:#2e7d32,color:#000
    style Transport fill:#ede7f6,stroke:#4527a0,color:#000
    style Adapters fill:#fff3e0,stroke:#e65100,color:#000
    style NG fill:#fff3e0,stroke:#dd2c00,color:#000
    style RC fill:#fff3e0,stroke:#0277bd,color:#000
    style VU fill:#fff3e0,stroke:#2e7d32,color:#000
```

### Publish Pipeline — Message Flow

```mermaid
flowchart TD
    A["publish(message)<br/>or attemptPublish(message)"] --> OBS1["ObservabilityAdapter.onPublish()"]
    OBS1 --> B{"messageTtlMs set?"}
    B -->|yes| B2{"TTL check:<br/>Date.now() - occurredAtUtc > ttlMs?"}
    B2 -->|expired| ERR1["BusValidationError<br/>code: timeout"]
    B2 -->|valid| C
    B -->|no| C

    C["Zod schema validation<br/>validators[messageName].safeParse()"]
    C -->|invalid| ERR2["BusValidationError<br/>code: validation"]
    C -->|no validator & !allowUnregistered| ERR2
    C -->|valid| D

    D{"DedupeGate<br/>enabled?"}
    D -->|yes| D2{"shouldDrop(messageId)?"}
    D2 -->|duplicate| DED["PublishOutcome: dedupe<br/>onDedupe() callback"]
    D2 -->|new| E
    D -->|no| E

    E["Policy chain<br/>composePolicies(defaultSensitivity, custom)"]
    E -->|"sensitivity = restricted"| ERR3["BusPolicyError<br/>code: unauthorized"]
    E -->|allowed| F

    F{"TopicRegistry<br/>configured?"}
    F -->|yes| F2{"assertCanPublish()<br/>allowedPublishers?<br/>messageVersion in range?"}
    F2 -->|unauthorized| ERR3
    F2 -->|incompatible version| ERR4["BusPolicyError<br/>code: incompatible-version"]
    F2 -->|ok| G
    F -->|no| G

    G["beforeDeliver hooks"]
    G --> H["MessageQueue.enqueue()"]

    H -->|"dispatch: sync"| I["runFlush() immediately"]
    H -->|"dispatch: microtask"| J["queueMicrotask(runFlush)"]

    I --> K["deliver()"]
    J --> K

    K --> OBS2["ObservabilityAdapter.onDeliver()"]
    OBS2 --> L["new CustomEvent&lt;MessageBase&gt;(type, {detail})<br/>EventTarget.dispatchEvent(event)"]
    L --> M["RequestResponseCoordinator.tryResolve()"]
    L --> N["Subscribers receive via addEventListener"]

    style A fill:#e8eaf6,stroke:#283593,color:#000
    style DED fill:#fff9c4,stroke:#f9a825,color:#000
    style ERR1 fill:#ffcdd2,stroke:#c62828,color:#000
    style ERR2 fill:#ffcdd2,stroke:#c62828,color:#000
    style ERR3 fill:#ffcdd2,stroke:#c62828,color:#000
    style ERR4 fill:#ffcdd2,stroke:#c62828,color:#000
    style L fill:#c8e6c9,stroke:#2e7d32,color:#000
    style N fill:#c8e6c9,stroke:#2e7d32,color:#000
```

### Subscribe & Delivery Flow

```mermaid
flowchart LR
    subgraph Subscriber["bus.subscribe(messageName, handler)"]
        S1["TopicRegistry.assertCanSubscribe()<br/>checks allowedSubscribers"]
        S2["EventTarget.addEventListener()<br/>type: @lkovari/.../message"]
    end

    subgraph Delivery["On CustomEvent dispatch"]
        D1["readBusMessageFromEvent(event)"]
        D2{"event instanceof CustomEvent?"}
        D3["MessageBaseSchema.safeParse(event.detail)"]
        D4{"detail.messageName<br/>matches subscription?"}
        D5{"detail.target set?"}
        D6{"target === subscriberId?"}
        D7["handler(detail)"]
    end

    S1 --> S2
    S2 -->|event fires| D1
    D1 --> D2
    D2 -->|no| DROP1["ignored"]
    D2 -->|yes| D3
    D3 -->|invalid| DROP2["return null"]
    D3 -->|valid| D4
    D4 -->|no| DROP3["skip"]
    D4 -->|yes| D5
    D5 -->|no target| D7
    D5 -->|has target| D6
    D6 -->|no match| DROP4["skip"]
    D6 -->|match| D7

    style Subscriber fill:#e3f2fd,stroke:#1565c0,color:#000
    style Delivery fill:#e8f5e9,stroke:#2e7d32,color:#000
    style D7 fill:#c8e6c9,stroke:#2e7d32,color:#000
```

### Framework Adapter Pattern

```mermaid
flowchart TB
    subgraph CoreAPI["Core API — Framework-Agnostic"]
        CB["createBus(options): Bus"]
        CHB["createHostBridge(options): MfeBridgeHandle"]
        BI["Bus interface<br/>publish() | subscribe() | request()<br/>attemptPublish() | observeAll()<br/>registerBeforeDeliver() | dispose()"]
        CB --> BI
    end

    subgraph AngularAdapter["Angular Adapter"]
        direction TB
        AP["provideBus(options)<br/>→ InjectionToken&lt;Bus&gt; via BUS_TOKEN<br/>→ DestroyRef auto-dispose"]
        AHP["provideHostBridge(options)<br/>→ InjectionToken&lt;MfeBridgeHandle&gt;<br/>→ injects BUS_TOKEN, DestroyRef auto-dispose"]
        ARP["provideRemotePlatformBus()<br/>→ reads window.__MFE_BRIDGE__<br/>→ provides BUS_TOKEN for remotes"]
        ABS["BusService<br/>publish() | request() | messages$()<br/>observeAll$() | registerBeforeDeliver()"]
        AHBS["HostBridgeService<br/>tryPublish() | getBus()"]
        AP --> ABS
        AHP --> AHBS
    end

    subgraph ReactAdapter["React Adapter"]
        direction TB
        RP["BusProvider<br/>→ React.Context&lt;Bus&gt;<br/>→ useRef for stable instance"]
        RHP["HostBridgeProvider<br/>→ useEffect lifecycle<br/>→ auto-dispose on unmount"]
        RUB["useBus() → useContext(BusContext)"]
        RUS["useSubscribe(name, handler)<br/>→ useEffect + useRef for latest handler"]
        RUP["usePublish() → useCallback wrapping bus.publish"]
        RP --> RUB
        RUB --> RUS
        RUB --> RUP
    end

    subgraph VueAdapter["Vue Adapter"]
        direction TB
        VP["createBusPlugin(options)<br/>→ app.provide(BusKey, bus)"]
        VHP["createHostBridgePlugin(options)<br/>→ getBusForApp() + createHostBridge<br/>→ app.provide(HostBridgeKey, bridge)"]
        VUB["useBus() → inject(BusKey)"]
        VUS["useSubscribe(name, handler)<br/>→ onMounted / onUnmounted lifecycle"]
        VP --> VUB
        VUB --> VUS
    end

    AP --> CB
    AHP --> CHB
    ARP -->|"window.__MFE_BRIDGE__.getBus()"| BI
    RP --> CB
    RHP --> CHB
    VP --> CB
    VHP --> CHB

    style CoreAPI fill:#e8f5e9,stroke:#2e7d32,color:#000
    style AngularAdapter fill:#fce4ec,stroke:#dd2c00,color:#000
    style ReactAdapter fill:#e3f2fd,stroke:#0277bd,color:#000
    style VueAdapter fill:#e8f5e9,stroke:#388e3c,color:#000
```

### Host–Remote Bridge Communication

```mermaid
flowchart TB
    subgraph HostApp["Host Application (Shell)"]
        H1["createBus(options)"] --> H2["Bus instance"]
        H2 --> H3["createHostBridge({bus, remotes, stateSync})"]
        H3 --> H4["MfeBridgeHandle"]
        H4 --> H5["window.__MFE_BRIDGE__ = handle"]
        H3 --> H6["StateSyncCoordinator<br/>getSnapshot(stateKey)<br/>getRevision(stateKey)"]
    end

    subgraph Bridge["window.__MFE_BRIDGE__"]
        BG1["protocolVersion: 1"]
        BG2["appId"]
        BG3["remotes[]"]
        BG4["getBus(): Bus"]
        BG5["tryPublish(msg): Ack | Nack"]
        BG6["getSnapshot(stateKey)"]
        BG7["dispose()"]
    end

    subgraph RemoteA["Remote A (e.g. Angular)"]
        RA1["provideRemotePlatformBus()<br/>or window.__MFE_BRIDGE__"]
        RA2["bridge.getBus()"]
        RA3["bus.subscribe('person:updated', handler)"]
        RA4["bridge.tryPublish(message)"]
    end

    subgraph RemoteB["Remote B (e.g. React)"]
        RB1["window.__MFE_BRIDGE__"]
        RB2["bridge.getBus()"]
        RB3["bus.subscribe('orders:filters-changed', handler)"]
        RB4["bridge.tryPublish(message)"]
    end

    subgraph TryPublishFlow["tryPublish internals"]
        TP1["withGeneratedIds()<br/>fills messageId, correlationId, occurredAtUtc"]
        TP2["bus.attemptPublish(normalized)"]
        TP3{"outcome?"}
        TP4["Ack {accepted: true, correlationId, receivedAtUtc}"]
        TP5["Nack {accepted: false, errorCode, message}"]
        TP1 --> TP2 --> TP3
        TP3 -->|delivered| TP4
        TP3 -->|dedupe / rejected| TP5
    end

    H5 --> Bridge
    Bridge --> RA1
    Bridge --> RB1
    RA1 --> RA2
    RA2 --> RA3
    RA2 --> RA4
    RB1 --> RB2
    RB2 --> RB3
    RB2 --> RB4

    RA4 --> TryPublishFlow
    RB4 --> TryPublishFlow

    TP2 -->|"dispatches on shared Bus"| H2

    style HostApp fill:#e8f5e9,stroke:#2e7d32,color:#000
    style Bridge fill:#fff3e0,stroke:#e65100,color:#000
    style RemoteA fill:#fce4ec,stroke:#dd2c00,color:#000
    style RemoteB fill:#e3f2fd,stroke:#0277bd,color:#000
    style TryPublishFlow fill:#f3e5f5,stroke:#6a1b9a,color:#000
    style TP4 fill:#c8e6c9,stroke:#2e7d32,color:#000
    style TP5 fill:#ffcdd2,stroke:#c62828,color:#000
```

### Request–Response Correlation

```mermaid
sequenceDiagram
    participant P as Publisher
    participant Bus as Bus (createBus)
    participant RRC as RequestResponseCoordinator
    participant S as Subscriber

    P->>Bus: request(message, timeoutMs, responseValidator?)
    Bus->>RRC: waitForResponse(messageId, timeoutMs)
    RRC-->>RRC: start timeout timer
    Bus->>Bus: runPublish(message) → validate → policy → enqueue
    Bus->>S: CustomEvent dispatched via EventTarget

    S->>Bus: publish(response with causationId = request.messageId)
    Bus->>Bus: validate → enqueue → deliver
    Bus->>RRC: tryResolve(response)
    RRC-->>RRC: match causationId → clear timer

    alt responseValidator provided
        RRC->>Bus: resolve promise
        Bus->>Bus: responseValidator.safeParse(result)
        Bus->>P: return validated TRes
    else no validator
        RRC->>Bus: resolve promise
        Bus->>P: return MessageBase
    end

    Note over RRC: On timeout → BusValidationError code: timeout
    Note over RRC: On dispose → rejects all pending with code: delivery
```

### State Sync Operations

```mermaid
flowchart TD
    subgraph StateSyncCoord["StateSyncCoordinator (attachStateSync)"]
        direction TB
        REV["revisions: Map&lt;stateKey, number&gt;"]
        SNAP["snapshots: Map&lt;stateKey, unknown&gt;"]
    end

    BDH["bus.registerBeforeDeliver hook<br/>filters kind === 'state'"]

    BDH --> PARSE["StateMessageSchema.safeParse()"]
    PARSE -->|invalid| SKIP["skip"]
    PARSE -->|valid| OP{"operation?"}

    OP -->|replace| REP["applyReplace()<br/>check conflict strategy<br/>set revision + snapshot"]
    OP -->|patch| PAT["applyPatch()<br/>mergePatch(current, incoming.payload)<br/>→ applyReplace with merged result"]
    OP -->|remove| REM["revisions.delete(key)<br/>snapshots.delete(key)"]
    OP -->|reset| RST["revisions.set(key, 0)<br/>snapshots.delete(key)"]

    subgraph ConflictCheck["Conflict Strategy"]
        CS1["last-writer-wins: always accept"]
        CS2["reject-if-stale: incomingRev <= currentRev → reject"]
        CS3["custom: customConflict(ctx) → accept | reject"]
    end

    REP --> ConflictCheck

    REP --> REV
    REP --> SNAP
    REM --> REV
    REM --> SNAP
    RST --> REV
    RST --> SNAP

    style StateSyncCoord fill:#e3f2fd,stroke:#1565c0,color:#000
    style ConflictCheck fill:#fff3e0,stroke:#e65100,color:#000
```

### Message Contract Hierarchy

```mermaid
classDiagram
    class MessageBase {
        +messageName: string
        +messageVersion: number
        +messageId: UUID
        +correlationId: UUID
        +causationId?: UUID
        +source: string
        +target?: string
        +occurredAtUtc: ISO datetime
        +kind: MessageKind
        +sensitivity: Sensitivity
        +validationDescriptor?: ValidationDescriptor
    }

    class EventMessage {
        +kind: "event"
        +eventKind: string
        +payload: T
    }

    class CommandMessage {
        +kind: "command"
        +commandName: string
        +payload: T
        +ackTimeoutMs?: number
    }

    class QueryMessage {
        +kind: "query"
        +queryName: string
        +payload: T
        +expectedResult?: string
        +timeoutMs?: number
    }

    class StateMessage {
        +kind: "state"
        +stateKey: string
        +operation: StateOperation
        +revision: number
        +payload: unknown
    }

    class UserContextMessage {
        +kind: "user-context"
        +payload: UserContext
    }

    class UserContext {
        +userId: string
        +displayName: string
        +avatarUrl?: URL
        +roles: string[]
        +tenant?: string
        +locale: string
        +featureFlags: Record
        +sessionVersion?: string
    }

    class MessageKind {
        <<enumeration>>
        event
        command
        query
        state
        user-context
    }

    class Sensitivity {
        <<enumeration>>
        public
        internal
        restricted
    }

    class StateOperation {
        <<enumeration>>
        replace
        patch
        remove
        reset
    }

    MessageBase <|-- EventMessage
    MessageBase <|-- CommandMessage
    MessageBase <|-- QueryMessage
    MessageBase <|-- StateMessage
    MessageBase <|-- UserContextMessage
    MessageBase --> MessageKind
    MessageBase --> Sensitivity
    StateMessage --> StateOperation
    UserContextMessage --> UserContext
```

## Multi-origin transport

The bus API stays the same: `publish`, `attemptPublish`, `sendCommand`, `request`, `subscribe`, and `observeAll`. Transport is an optional layer that connects a host and a remote that run in **separate browsing contexts**. If you never set a `TransportMode`, the library keeps the current in-process SameOrigin path: `createBus` + `createHostBridge` + `window.__MFE_BRIDGE__`. No transport listener is created.

Public mode union:

```ts
type TransportMode = 'SameOrigin' | 'CrossOrigin';
```

Import from the root package or from `@lkovari/microfrontend-platform-communication/transport`.

Mode selection is always explicit. The library never probes `window.parent.location` to guess a mode.

### When to use each path

| Scenario | Path | Technology | Copying | Delivery | Security checks |
| --- | --- | --- | --- | --- | --- |
| Same-window Module Federation | Default (no `TransportMode`) | WHATWG `EventTarget` + `CustomEvent` | None — object references | Sync or microtask, same JS realm | Bridge token on `getBus` / `tryPublish` when configured |
| Same-origin iframe | Explicit `SameOrigin` | Parent `window.__MFE_BRIDGE__.tryPublish` and parent bus `observeAll` | None — object references | Same-origin direct call; receive via parent `observeAll` | Parent bridge handle + token; missing/invalid bridge throws |
| Cross-origin iframe | Explicit `CrossOrigin` | W3C `window.postMessage` | Browser structured clone | Asynchronous | Exact `peerOrigin` (never `'*'`), `event.origin`, `event.source`, Zod, `tokensEqual`, `protocolVersion` |

`MessageChannel`, `BroadcastChannel`, SharedWorker, and automatic iframe discovery are out of scope for `0.4.0`.

### Default path — in-process SameOrigin

Use this when the host and remotes share one JavaScript realm: Module Federation loads remote bundles into the host page. Technology: WHATWG `EventTarget` and `CustomEvent`. Delivery passes the same object reference. There is no serialization and no `postMessage`.

This is the Module Federation default because remotes already run in the host window. `provideBus`, `provideHostBridge`, and `provideRemotePlatformBus` keep their current signatures. They do not take a required transport option.

```mermaid
flowchart LR
    Remote["Remote same window"] -->|"getBus / tryPublish"| Bridge["window.__MFE_BRIDGE__"]
    Bridge --> HostBus["Host Bus EventTarget"]
    HostBus -->|"CustomEvent object reference"| Remote
```

The diagram shows the default topology. The remote reads `window.__MFE_BRIDGE__` on its own window, obtains the host bus, and publishes through the bridge. No transport object exists. If the bridge is missing, `provideRemotePlatformBus` still fails the same way it did before `0.4.0`.

```mermaid
sequenceDiagram
    participant Remote
    participant Bridge as Host bridge
    participant Bus as Host Bus
    participant Sub as Subscriber

    Remote->>Bridge: tryPublish(message, token?)
    Bridge->>Bus: attemptPublish
    Bus->>Bus: Zod, policy, registry, dedupe, TTL
    Bus->>Sub: CustomEvent with the same object reference
```

Publish and subscribe stay on one `EventTarget`. Validation, policy, and delivery order are unchanged from earlier releases.

### Explicit SameOrigin transport — same-origin iframe

Use this when the remote runs in an iframe whose origin matches the host, so `window.parent.__MFE_BRIDGE__` is readable. Technology: a direct call to the parent bridge. There is no `postMessage` and no structured clone.

Send path: child `createSameOriginTransport({ parentWindow, token })` calls `parent.__MFE_BRIDGE__.tryPublish(message, token)`. If the parent bridge is missing or invalid, construction throws. A rejected `tryPublish` is not treated as success.

Receive path: the same transport subscribes to the parent bus `observeAll`. Parent publishes therefore reach the child transport `onReceive` handler as object references.

```mermaid
flowchart TB
    subgraph ChildFrame["Same-origin iframe"]
        ChildBus["Child local Bus"]
        SameTx["SameOriginTransport"]
        ChildBus --> SameTx
    end
    subgraph HostPage["Host page"]
        ParentBridge["parent.__MFE_BRIDGE__"]
        HostBus["Host Bus"]
        ParentBridge --> HostBus
    end
    SameTx -->|"tryPublish(message, token)"| ParentBridge
    HostBus -->|"observeAll"| SameTx
    SameTx -->|"attemptPublish"| ChildBus
```

The child owns a local bus. `createTransportBus` forwards local publishes to `SameOriginTransport`, which calls the parent bridge. Host publishes appear on the parent bus; the child transport hears them through `observeAll` and delivers them into the child bus with `attemptPublish`.

```mermaid
sequenceDiagram
    participant Child as Child local Bus
    participant Tx as SameOriginTransport
    participant Bridge as Parent bridge
    participant Host as Host Bus
    participant ChildSub as Child subscriber

    Child->>Tx: observeAll sees local publish
    Tx->>Bridge: tryPublish(message, token)
    Bridge->>Host: attemptPublish
    Host->>Tx: observeAll
    Tx->>Child: attemptPublish(markRemote)
    Child->>ChildSub: CustomEvent
    Host->>Tx: later host publish via observeAll
    Tx->>Child: attemptPublish(markRemote)
    Child->>ChildSub: host message
```

Child publish reaches the host bus, then returns through parent `observeAll`. Echo suppression on the transport bus drops that echo so the child subscriber sees the message once. A later host publish follows the receive half of the same path.

### CrossOrigin transport — cross-origin iframe

Use this when the iframe origin differs from the host. Technology: W3C `window.postMessage`. The library does **not** run its own `JSON.stringify` / `JSON.parse` round trip. The browser structured-clones the wire object `{ token, env }` before the other browsing context receives it.

Construction requires a precise `peerOrigin`. An empty string or `'*'` throws before any `message` listener is registered.

Send, step by step:

1. The sender Zod-validates the `WireEnvelope` (`protocolVersion`, `kind`, `message`). An invalid envelope throws; the listener stays alive.
2. The sender calls `peer.postMessage({ token, env }, peerOrigin)`. The second argument is the exact peer origin.
3. The browser structured-clones the payload. The receiver gets a new object. Functions, class instances, and `EventTarget` values cannot cross this boundary. TypeScript types are not preserved automatically; the receiver re-validates.
4. Delivery is asynchronous.

Receive, step by step:

1. The `message` listener checks `event.origin === peerOrigin`.
2. It checks `event.source === peer`.
3. It Zod-parses `{ token, env }` and the inner `WireEnvelope`.
4. It compares the token with `tokensEqual`.
5. It requires `protocolVersion === MFE_BRIDGE_PROTOCOL_VERSION` (currently `1`). An unknown version is dropped.
6. A valid envelope is handed to `createTransportBus`, which calls local `attemptPublish`. Zod, policy, registry, TTL, and dedupe run again on the receiving bus.

Any failed receive check drops the message. The listener stays registered. The token is never written to logs or observability payloads.

```mermaid
flowchart LR
    subgraph HostSide["Host browsing context"]
        HostBus["Host local Bus"]
        HostTx["Host CrossOriginTransport"]
        HostBus --> HostTx
    end
    subgraph ChildSide["Child browsing context"]
        ChildTx["Child CrossOriginTransport"]
        ChildBus["Child local Bus"]
        ChildTx --> ChildBus
    end
    HostTx -->|"postMessage({ token, env }, childOrigin)"| ChildTx
    ChildTx -->|"postMessage({ token, env }, hostOrigin)"| HostTx
```

Each side owns a local bus and a `CrossOriginTransport`. The transports are peers: each `peer` is the other window, and each `peerOrigin` is the other origin.

```mermaid
sequenceDiagram
    participant Sender as Sender transport
    participant Browser
    participant Receiver as Receiver transport
    participant Bus as Receiver local Bus

    Sender->>Sender: Zod-validate WireEnvelope
    Sender->>Browser: postMessage({ token, env }, peerOrigin)
    Browser->>Browser: structured clone
    Browser->>Receiver: MessageEvent
    Receiver->>Receiver: origin, source, Zod, tokensEqual, protocolVersion
    Receiver->>Bus: attemptPublish
    Bus->>Bus: Zod, policy, registry, TTL, dedupe
```

This is browser structured clone, not a library JSON codec. Consequences:

- The received `message` and `payload` are new object references. Content matches; identity does not.
- An own property whose value is `undefined` survives structured clone: the received payload still has that key, and the value is `undefined`.
- Contract timestamps are already ISO strings (`occurredAtUtc`). A `Date` instance is not part of the wire contract.
- Non-cloneable payloads make `postMessage` throw. That send fails; the receive listener stays alive.

```mermaid
flowchart TD
    Event["message event"] --> Origin{"origin === peerOrigin?"}
    Origin -->|no| Drop["drop; listener stays"]
    Origin -->|yes| Source{"source === peer?"}
    Source -->|no| Drop
    Source -->|yes| Schema{"Zod token + WireEnvelope?"}
    Schema -->|no| Drop
    Schema -->|yes| Token{"tokensEqual?"}
    Token -->|no| Drop
    Token -->|yes| Version{"protocolVersion === 1?"}
    Version -->|no| Drop
    Version -->|yes| Deliver["onReceive → attemptPublish"]
```

Invalid origin, source, schema, token, or protocol version never throws out of the listener. The next valid message is still delivered.

### Why CrossOrigin uses `postMessage` and not `MessageChannel`

For the current `0.4.0` topology, `MessageChannel` is not required. It is justified in a few specific cases, mainly isolation and workers.

The current CrossOrigin path is host ↔ iframe window. For that, `window.postMessage({ token, env }, peerOrigin)` is enough: there is an exact origin, `event.origin` and `event.source` checks, and the browser structured-clones the payload. `MessageChannel` would use the same structured clone, so it is not faster by itself and does not preserve types better.

**When it would be justified**

- The token and the bus message should not travel on the global `window` `message` event. Today any `message` listener on the same window can see the `{ token, env }` packet. `MessagePort` is a dedicated two-ended channel: after the handshake, later traffic does not appear on the global `message` event.
- Worker or multiple independent channels. With a worker, `MessagePort` is the natural API. If the same two windows needed several isolated buses, ports give that more cleanly than a shared `window` listener.
- Multiple remotes, each with its own channel. If many iframes appear later and each has its own transferred port, there is less global `message` noise.

**When it is not justified**

- One host and one iframe, with the current checks.
- Same-page Module Federation: `EventTarget` is the correct default.
- Same-origin iframe where the parent bridge is readable: the SameOrigin transport copies nothing.

Important constraint: in the cross-origin case, `MessageChannel` does not replace `postMessage`. The `MessagePort` still has to be transferred to the other origin with `postMessage` first. After that, bus traffic can move onto the port.

In summary: for the `0.4.0` iframe bus, `postMessage` is correct and sufficient. `MessageChannel` becomes justified if the token and later messages should leave the global `window` `message` event, or if a worker / multiple dedicated channels must be handled.

`MessageChannel` / `MessagePort` transport is **not implemented in `0.4.0`**. It is listed as a future improvement.

### Package layer with transport

```mermaid
graph TB
    subgraph Package["Package layers"]
        ContractsLayer["src/contracts + src/schemas"]
        CoreLayer["src/core<br/>createBus / createHostBridge"]
        TransportLayer["src/transport"]
        AdapterLayer["src/angular / react / vue"]
        ContractsLayer --> CoreLayer
        TransportLayer --> CoreLayer
        AdapterLayer --> CoreLayer
    end
    subgraph DefaultPath["Default — no TransportMode"]
        RemoteSame["Remote same window"] -->|"getBus"| HostBusDefault["Host Bus"]
    end
    subgraph SameOriginPath["SameOrigin iframe"]
        ChildBusA["Child local Bus"] --> SameTx["SameOriginTransport"]
        SameTx -->|"parent.tryPublish"| HostBusSame["Host Bus"]
        HostBusSame -->|"observeAll"| SameTx
    end
    subgraph CrossOriginPath["CrossOrigin iframe"]
        ChildBusB["Child local Bus"] --> CrossTx["CrossOriginTransport"]
        CrossTx -->|"postMessage"| HostTx["Host CrossOriginTransport"]
        HostTx --> HostBusCross["Host Bus"]
    end
    CoreLayer --> DefaultPath
    TransportLayer --> SameOriginPath
    TransportLayer --> CrossOriginPath
```

`src/transport` sits beside `src/core`. Core remains the default runtime. Transport is opt-in. When `TransportMode` is unset, only the default branch runs. Explicit SameOrigin and CrossOrigin branches are constructed by the caller. `createSwitchableTransport` swaps SameOrigin and CrossOrigin factories. `createTransportBus` wraps a local bus so application code keeps calling `publish` / `subscribe` / `request`.

### Switchable transport

`createSwitchableTransport({ factories, initialMode })` exposes `mode`, `send`, `onReceive`, `dispose`, and `switchTo(mode): Promise<void>`.

Same-mode `switchTo` is a no-op: the active transport is not disposed. A real switch:

1. Pauses sends and queues them in a FIFO outbox.
2. Yields so callers can publish during the switch.
3. Creates the next transport from the factory for the target mode.
4. Disposes the old transport and removes its listener.
5. Flushes the outbox FIFO onto the new transport.

Receive handlers stay on the switchable wrapper, so the same handler continues after the switch. Overlapping `switchTo` calls run in order. The next transport is created before the old one is disposed. If a factory throws, the error propagates, the previous transport stays active, queued sends flush on that previous transport, and the wrapper does not stay paused. `dispose` during a switch rejects the switch and does not recreate a transport.

```mermaid
flowchart TD
    Start["switchTo(nextMode)"] --> Same{"same mode and idle?"}
    Same -->|yes| Noop["no-op"]
    Same -->|no| Pause["pause; enqueue sends"]
    Pause --> Yield["await Promise.resolve()"]
    Yield --> Factory["factories[nextMode]()"]
    Factory -->|throws| Fail["rethrow; keep previous transport; flush outbox; unpause"]
    Factory -->|ok| DisposeOld["dispose old transport"]
    DisposeOld --> Bind["bind new transport"]
    Bind --> Flush["flush outbox FIFO"]
```

There is no extra transport timeout. Existing `request` / `sendCommand` timeouts still apply.

### Transport bus, echo prevention, request/response

`createTransportBus({ local, transport, resyncState? })` returns a `Bus`. The local bus **must** enable dedupe (`dedupe: { enabled: true, windowMs }`). Without dedupe, a repeated remote `messageId` can be delivered twice. `observeAll` re-parses the event through Zod, so object identity is not enough for echo suppression; the wrapper also tracks remote `messageId`s.

Outgoing: local `observeAll` skips remote-marked messages and otherwise `transport.send`s a `WireEnvelope`. Incoming: `markRemote` + local `attemptPublish`. The remote mark is a `WeakSet`. It is not a wire field.

Wire `kind`:

- no `causationId` → `publish`
- `causationId` matching a pending local `sendCommand` → `ack`
- other `causationId` → `response`

Incoming envelopes of every kind go through `attemptPublish`. The request coordinator still resolves by `causationId === request.messageId`.

```mermaid
sequenceDiagram
    participant Child as Child transport Bus
    participant ChildTx as Child transport
    participant HostTx as Host transport
    participant Host as Host transport Bus
    participant HostHandler as Host subscriber

    Child->>ChildTx: request / sendCommand
    ChildTx->>HostTx: WireEnvelope kind publish
    HostTx->>Host: attemptPublish
    Host->>HostHandler: query or command
    HostHandler->>Host: response or ack with causationId
    Host->>HostTx: WireEnvelope kind response or ack
    HostTx->>ChildTx: deliver
    ChildTx->>Child: attemptPublish
    Child->>Child: coordinator resolves by causationId
```

`request` and `sendCommand` keep their local coordinator. The response or ack travels back on the transport and is published locally, which resolves the Promise. The responder must still set `causationId` to the request or command `messageId`.

```mermaid
flowchart LR
    LocalPub["Local publish"] --> Observe["local.observeAll"]
    Observe --> Remote{"remote mark or remote messageId?"}
    Remote -->|yes| Skip["do not send"]
    Remote -->|no| Send["transport.send"]
    Incoming["transport.onReceive"] --> Mark["markRemote + remember messageId"]
    Mark --> Attempt["local.attemptPublish"]
```

A message that arrived from the peer is marked remote before local delivery. When that delivery hits `observeAll`, the wrapper skips `transport.send`, so the peer does not receive its own message back.

### Pending requests during `switchTo`

When `createTransportBus` wraps a `SwitchableTransport`, a real mode change first calls `failPendingRequests` with `BusValidationError` code `delivery` and message `transport switched; retry the request`. Same-mode `switchTo` does not fail pending work. After the switch, the caller retries with a new `messageId`.

```mermaid
sequenceDiagram
    participant App
    participant Bus as Transport Bus
    participant Switch as SwitchableTransport

    App->>Bus: request(query)
    App->>Switch: switchTo('CrossOrigin')
    Switch->>Bus: failPendingRequests
    Bus-->>App: BusValidationError code delivery, retry
    Switch->>Switch: create CrossOrigin, dispose old, flush outbox
    App->>Bus: request(query with new messageId)
    Bus-->>App: response
```

### State resync after switch

`resyncState` is optional and caller-owned because the state coordinator does not list keys:

```ts
resyncState: {
  stateKeys: ['person'],
  getSnapshot: (stateKey) => coordinator.getSnapshot(stateKey),
  getRevision: (stateKey) => coordinator.getRevision(stateKey),
  buildReplaceMessage: (stateKey, snapshot, revision) => replaceMessage,
}
```

After a real mode change, the wrapper republishes each listed key as a `replace` message using the live snapshot and `getRevision`. Switch the receiving side first, then the sending side, so the receiver is already listening on the new transport when the snapshot is published.

### Security

- The host generates the access token (`generateAccessToken` / `createHostBridge({ accessToken })`) and passes it out-of-band: iframe init data or a provider option. Never put the token in a URL query.
- CrossOrigin `postMessage` always uses the exact `peerOrigin`. `'*'` is rejected at construction.
- Receive checks origin, source, Zod, `tokensEqual`, and `protocolVersion`.
- Token values must not be logged.
- Incoming remote messages still pass the receiving bus policy, registry, and sensitivity checks.

### Required wiring

- Enable dedupe on every local bus that is wrapped by `createTransportBus`.
- Call `switchTo` yourself only when the runtime mode actually changes. There is no automatic mode detection. Fixed SameOrigin or CrossOrigin wiring does not need `switchTo`.
- Retry `request` / `sendCommand` after a switch-time `delivery` rejection.
- Dispose the transport bus, the local bus, and the transport. `createTransportBus().dispose()` removes its observers and restores a wrapped `switchTo`; it does not dispose the injected local bus or transport.

### Case studies

#### 1. Default host and remote, no transport

```ts
import {
  createBus,
  createHostBridge,
} from '@lkovari/microfrontend-platform-communication';

const hostBus = createBus({
  appId: 'shell-host',
  dispatch: 'microtask',
  dedupe: { enabled: true, windowMs: 5000 },
  validators: { 'orders:filters-changed': OrdersFiltersEventSchema },
});

createHostBridge({
  appId: 'shell-host',
  bus: hostBus,
  remotes: ['remote-orders'],
});

const remoteBus = window.__MFE_BRIDGE__?.getBus();
remoteBus?.subscribe('orders:filters-changed', (message) => {
  void message;
});
```

This is the current Module Federation path. No `TransportMode`, no `message` listener.

#### 2. Same-origin iframe remote

```ts
import {
  createBus,
  createHostBridge,
  createSameOriginTransport,
  createTransportBus,
} from '@lkovari/microfrontend-platform-communication';

const hostBus = createBus({
  appId: 'shell-host',
  dispatch: 'sync',
  dedupe: { enabled: true, windowMs: 5000 },
  validators: { 'orders:filters-changed': OrdersFiltersEventSchema },
});

createHostBridge({
  appId: 'shell-host',
  bus: hostBus,
  remotes: ['remote-orders'],
  accessToken,
});

const childLocal = createBus({
  appId: 'remote-orders',
  dispatch: 'sync',
  dedupe: { enabled: true, windowMs: 5000 },
  validators: { 'orders:filters-changed': OrdersFiltersEventSchema },
});

const child = createTransportBus({
  local: childLocal,
  transport: createSameOriginTransport({
    parentWindow: window.parent,
    token: accessToken,
  }),
});

child.publish(filtersChangedMessage);
```

The host keeps `createBus` + `createHostBridge`. The iframe child uses a local bus plus SameOrigin transport. Parent bridge access must succeed; otherwise construction throws.

#### 3. Cross-origin iframe remote

```ts
import {
  createBus,
  createCrossOriginTransport,
  createTransportBus,
} from '@lkovari/microfrontend-platform-communication';

const hostLocal = createBus({
  appId: 'shell-host',
  dispatch: 'sync',
  dedupe: { enabled: true, windowMs: 5000 },
  validators: { 'orders:filters-changed': OrdersFiltersEventSchema },
});

iframe.addEventListener('load', () => {
  const peer = iframe.contentWindow;
  if (peer === null) {
    throw new Error('iframe contentWindow is not available');
  }
  const host = createTransportBus({
    local: hostLocal,
    transport: createCrossOriginTransport({
      peer,
      peerOrigin: 'https://remote.example',
      token: accessToken,
    }),
  });
  void host;
});

const childLocal = createBus({
  appId: 'remote-orders',
  dispatch: 'sync',
  dedupe: { enabled: true, windowMs: 5000 },
  validators: { 'orders:filters-changed': OrdersFiltersEventSchema },
});

const child = createTransportBus({
  local: childLocal,
  transport: createCrossOriginTransport({
    peer: window.parent,
    peerOrigin: 'https://host.example',
    token: accessToken,
  }),
});
```

Both sides use CrossOrigin transport. Create the host transport after the iframe `load` event, and only when `contentWindow` is present. `peerOrigin` is the other window's origin. The token is supplied by the host out-of-band, never from the iframe URL.

#### 4. Request and `sendCommand` across the transport

```ts
host.subscribe('orders:query', (message) => {
  host.publish({
    ...resultMessage,
    correlationId: message.correlationId,
    causationId: message.messageId,
  });
});

host.subscribe('orders:refresh', (message) => {
  host.publish({
    ...ackMessage,
    correlationId: message.correlationId,
    causationId: message.messageId,
  });
});

const response = await child.request(queryMessage, 5000);
const ack = await child.sendCommand(commandMessage);
```

Register the host handlers before the child waits. The responder sets `causationId` to the incoming `messageId`. The child coordinator resolves when that response or ack is `attemptPublish`ed locally after transport delivery.

#### 5. `switchTo('CrossOrigin')` after the iframe loads

This example keeps the same iframe document. The iframe starts same-origin. The host creates the bridge first. The child then starts in SameOrigin. After `load`, the host installs CrossOrigin and the child calls `switchTo('CrossOrigin')`. An origin navigation would reload the child, so the new document must start in `CrossOrigin` instead of calling `switchTo`.

Host page, before the iframe child boots:

```ts
import {
  createBus,
  createCrossOriginTransport,
  createHostBridge,
  createTransportBus,
} from '@lkovari/microfrontend-platform-communication';

const hostLocal = createBus({
  appId: 'shell-host',
  dispatch: 'sync',
  dedupe: { enabled: true, windowMs: 5000 },
  validators: { 'orders:query': OrdersQuerySchema, 'orders:result': OrdersResultSchema },
});

createHostBridge({
  appId: 'shell-host',
  bus: hostLocal,
  remotes: ['remote-orders'],
  accessToken,
});

iframe.addEventListener('load', () => {
  const peer = iframe.contentWindow;
  if (peer === null) {
    throw new Error('iframe contentWindow is not available');
  }
  const host = createTransportBus({
    local: hostLocal,
    transport: createCrossOriginTransport({
      peer,
      peerOrigin: childOrigin,
      token: accessToken,
    }),
  });
  host.subscribe('orders:query', (message) => {
    queueMicrotask(() => {
      host.publish({
        ...resultMessage,
        correlationId: message.correlationId,
        causationId: message.messageId,
      });
    });
  });
  void host;
});
```

Child iframe, after the parent bridge exists:

```ts
import {
  createBus,
  createCrossOriginTransport,
  createSameOriginTransport,
  createSwitchableTransport,
  createTransportBus,
} from '@lkovari/microfrontend-platform-communication';

const childLocal = createBus({
  appId: 'remote-orders',
  dispatch: 'sync',
  dedupe: { enabled: true, windowMs: 5000 },
  validators: { 'orders:query': OrdersQuerySchema, 'orders:result': OrdersResultSchema },
});

const childSwitch = createSwitchableTransport({
  initialMode: 'SameOrigin',
  factories: {
    SameOrigin: () =>
      createSameOriginTransport({
        parentWindow: window.parent,
        token: accessToken,
      }),
    CrossOrigin: () =>
      createCrossOriginTransport({
        peer: window.parent,
        peerOrigin: hostOrigin,
        token: accessToken,
      }),
  },
});
const child = createTransportBus({ local: childLocal, transport: childSwitch });

async function moveChildToCrossOrigin(): Promise<void> {
  const pending = child.request(queryMessage, 5000);
  const switching = childSwitch.switchTo('CrossOrigin');
  try {
    await pending;
  } catch {
    await switching;
    await child.request(
      { ...queryMessage, messageId: crypto.randomUUID() },
      5000,
    );
    return;
  }
  await switching;
}
```

Call `moveChildToCrossOrigin()` only after the host `load` handler has installed the CrossOrigin listener. If a request is in flight when the child mode actually changes, it rejects with `BusValidationError` `delivery` and a retryable message. Retry after `switchTo` resolves, with a new `messageId`. A cross-origin iframe must start in `CrossOrigin`; SameOrigin construction throws when the parent bridge is not readable.

#### 6. Later consumer hosts (no change in those repos this release)

A Module Federation host that later embeds an iframe remote would:

1. Keep the default bus + bridge for same-window remotes.
2. Create a host local bus with dedupe for the iframe channel.
3. After the iframe `load` event:
   - Same-origin iframe: the child creates `createSameOriginTransport({ parentWindow: window.parent, token })`. The host keeps `createHostBridge`. SameOrigin does not take a `peerOrigin`.
   - Cross-origin iframe: both sides create `createCrossOriginTransport` with the other window as `peer` and the exact other origin as `peerOrigin`.
4. Wrap each iframe-side local bus with `createTransportBus`. The host may pass `resyncState` for host-owned keys. Switch the receiver first, then the sender.
5. Pass the access token into the iframe through init data, not the URL. The child must install the matching local bus, transport, and `createTransportBus`.

`provideRemotePlatformBus` stays same-window in `0.4.0`. Iframe wiring in consumer applications is a later change.

### Public transport exports

- Types: `TransportMode`, `WireEnvelopeKind`, `WireEnvelope`, `MessageTransport`
- Schemas: `WireEnvelopeKindSchema`, `WireEnvelopeSchema`, `CrossOriginWirePayloadSchema`
- Factories: `createSameOriginTransport`, `createCrossOriginTransport`, `createSwitchableTransport`, `createTransportBus`
- `tokensEqual` is exported from `/core`

`WireEnvelope`:

```ts
interface WireEnvelope {
  readonly protocolVersion: typeof MFE_BRIDGE_PROTOCOL_VERSION;
  readonly kind: 'publish' | 'ack' | 'response';
  readonly message: MessageBase;
}
```

## Install

pnpm add @lkovari/microfrontend-platform-communication zod

Optional peer dependencies:
- @angular/core
- react
- rxjs
- vue

## Entry points

- root package: contracts, schemas, core, transport
- /contracts: only types
- /schemas: Zod validation schemas
- /core: createBus, createHostBridge, policy, registry, state sync, observability adapters
- /angular: Angular providers and service
- /react: React providers and hooks
- /vue: Vue plugins and composables
- /transport: SameOrigin / CrossOrigin transports, switchable transport, createTransportBus

Note:
React and Vue hooks are NOT exported from root, must import from /react or /vue.
Transport factories are exported from the root package and from /transport.

## Quick usage

Host side:

Create bus with validators, then create bridge.

Example:

const bus = createBus({
  appId: 'shell-host',
  dispatch: 'microtask',
  dedupe: { enabled: true, windowMs: 5000 },
  validators: {
    'orders:filters-changed': EventMessageSchema,
  },
});

createHostBridge({
  appId: 'shell-host',
  bus,
  remotes: ['remote-orders', 'remote-profile'],
  stateSync: { enabled: true, initialRevisions: { person: 0 } },
});

Remote side:

Get bus from global bridge:

const bridge = window.__MFE_BRIDGE__;
const bus = bridge.getBus();

Subscribe:

const PersonUpdatedSchema = EventMessageSchema.extend({
  payload: z.object({
    id: z.string(),
    name: z.string(),
  }),
});

bus.subscribe(
  'person:updated',
  (message) => {
    const parsed = PersonUpdatedSchema.safeParse(message);
    if (!parsed.success) {
      return;
    }
    console.log(parsed.data.payload.name);
  },
  { subscriberId: 'remote-profile' },
);

Publishing:

Use bridge.tryPublish(message)
Host will fill missing metadata like:
- messageId
- correlationId
- occurredAtUtc

Also return Ack / Nack result.

For `request()`, prefer passing a response validator as third argument:

`bus.request(requestMessage, 5000, ResponseSchema)`

## Message kinds (`MessageKind`)

The sections **`event`** through **`user-context`** below are the kinds implemented in code. See also **[Possible future kinds (not in code)](#possible-future-kinds-not-in-code)** for ideas not in `MessageKind` today.

Every message has a `kind` field that classifies how the bus and host should treat it. All kinds share the same base envelope (`messageName`, `messageVersion`, `messageId`, `correlationId`, optional `causationId`, `source`, optional `target`, `occurredAtUtc`, `sensitivity`, optional `validationDescriptor`). Zod schemas live under `/schemas`; TypeScript contracts under `/contracts`.

### `event`

Fire-and-forget notifications: something already happened and subscribers may react. There is no built-in reply channel; use `correlationId` / separate messages if you need follow-up traffic.

| Field | Role |
| --- | --- |
| `eventKind` | Non-empty string sub-type of the event (e.g. domain-specific label alongside `messageName`). |
| `payload` | Arbitrary data for subscribers. |

Typical uses: filters changed, navigation completed, feature flags updated, remote readiness signals.

### `command`

An imperative action the host or another participant should perform. Use `bus.sendCommand(command)` to publish a command and await acknowledgement: the bus waits (bounded by `ackTimeoutMs`, default 5000 ms) for any message whose `causationId` equals the command's `messageId`, then resolves an `Ack`, or an `Nack` with `errorCode: 'timeout'` if no acknowledgement arrives. Plain `bus.publish(command)` remains fire-and-forget.

| Field | Role |
| --- | --- |
| `commandName` | Non-empty string naming the command. |
| `payload` | Arguments for the handler. |
| `ackTimeoutMs` | Optional ACK wait used by `sendCommand()` (defaults to 5000 ms). |

Typical uses: request navigation, trigger a host-side operation, ask another remote to refresh.

### `query`

A request for information that expects a result shape. Use `bus.request(query)` to publish and await the response. When you omit the explicit `timeoutMs` argument, the bus falls back to the query message's own `timeoutMs` field (then to the 5000 ms default). When `expectedResult` is set and you do not pass a response validator, the bus also asserts the response `messageName` equals `expectedResult`.

| Field | Role |
| --- | --- |
| `queryName` | Non-empty string naming the query. |
| `payload` | Input to the query. |
| `expectedResult` | Optional response `messageName` the bus enforces when no response validator is supplied. |
| `timeoutMs` | Optional wait used by `request()` when no explicit timeout argument is given. |

Typical uses: read shared UI or host state without mutating it, resolve a capability or configuration snapshot.

### `state`

Synchronized shared state under a key, with explicit revisions and an operation that says how to apply the payload. Host bridge state sync is aligned with this model when enabled.

| Field | Role |
| --- | --- |
| `stateKey` | Non-empty string identifying the state slice (e.g. `person`, domain entity). |
| `operation` | One of `replace`, `patch`, `remove`, `reset` (see below). |
| `revision` | Non-negative integer; monotonic per `stateKey` for optimistic concurrency and ordering. |
| `payload` | The state value or delta, depending on operation and convention. |

**State operations**

| Operation | Meaning |
| --- | --- |
| `replace` | Substitute the entire value for `stateKey` with `payload`. |
| `patch` | Apply a recursive (deep) merge-patch: nested objects are merged key-by-key, and a `null` value **deletes** that key (RFC 7396-style). To store a literal `null`, use `replace`. |
| `remove` | Drop the value for `stateKey` (payload may be empty or carry metadata). |
| `reset` | Restore initial or default state for that key. |

> **`patch` semantics:** `applyPatch` (`src/core/state-sync.ts`) performs a deep merge-patch via `mergePatch`. Nested objects are merged recursively; a `null` value removes the corresponding key rather than setting it to `null`. If you need to persist a literal `null`, send a `replace` instead.

Typical uses: shared entity snapshot across remotes, host-managed session-scoped data with revision checks.

### `user-context`

A dedicated kind for the signed-in user’s **non-sensitive** display and routing context. The payload is structured (`UserContext`), not an unconstrained blob: user id, display name, optional avatar, UI roles, optional tenant, locale, feature flags, optional session version string.

Typical uses: broadcast after login, tenant or locale switch, role changes that affect UI only. Tokens and authorization matrices still belong on the server; this kind is for coordination and display alignment across microfrontends.

## Possible future kinds (not in code)

These values are **not** part of `MessageKind` in this repository; they are suggestions only. Teams sometimes model similar ideas on top of `event`, `command`, or `query`, or keep a separate enum outside the bus contracts:

| Kind (hypothetical) | Why it might exist |
| --- | --- |
| `notification` | User-visible alerts (toast, banner) with severity, deduplication id, and optional action ids—distinct from domain `event` noise. |
| `error` | Standardized failure envelope (code, message, retryable flag) for correlated replies instead of ad hoc error shapes in payloads. |
| `lifecycle` | Explicit mount/unmount, activation, or route-attached scope for a remote (host orchestration). |
| `capability` | Advertise or negotiate features, versions, or message names a remote supports (discovery). |
| `heartbeat` | Cheap periodic liveness or SLA probes, possibly with stricter TTL than generic events. |
| `dead-letter` | Move undeliverable or invalid messages to an auditable channel for tooling. |

Adding a new kind would require updating `MessageKind`, the corresponding Zod schemas, host bridge policy, and documentation together.

## Message categories

Auth:
- auth:login-completed
- auth:logout-completed
- session:expired

User:
- user:context-updated
- roles:changed

Navigation:
- navigation:requested
- navigation:completed

Cross-app:
- tenant:changed
- person:updated
- orders:filters-changed

Runtime:
- feature-flags:updated
- runtime:manifest-updated

Invalidation:
- cache:invalidated
- refresh-requested

Health (conventions — not built-in state machine in 0.x):

- `remote:ready` — remote mounted and subscribed; host may enable routes
- `remote:failed` — remote load or bootstrap failed; host may show fallback UI

## Security model

Important rule: do **not** send sensitive data via the bus.

**Allowed on the bus (`public` / `internal`):**

- Display names, tenant id, locale, UI-only roles
- Feature flags, routing state, non-PII coordination payloads
- Structured `user-context` without tokens

**Never on the bus (any sensitivity):**

- Access tokens, refresh tokens, API keys
- CrossOrigin still carries the bridge access token in the `postMessage` wrapper `{ token, env }`, beside the bus message. That wrapper is not a bus payload. Keep the token out-of-band, never in a URL, and never in logs.
- Full auth claims or permission matrices
- PII (email, phone, government id, full address)
- Secrets, credentials, session cookies

**`internal` sensitivity policy:** use only for team-trusted coordination (UI routing state, layout, non-sensitive host metadata). Do not use `internal` to bypass restrictions for user PII or auth data.

**Enterprise recommendation:** configure `TopicRegistry` with `allowedPublishers` and `allowedSubscribers` per `messageName`. The bus does not cryptographically bind `source` — registry + deploy-time review is the ACL layer.

```typescript
const registry = new TopicRegistry();
registry.register({
  messageName: 'person:updated',
  allowedPublishers: ['remote-profile', 'shell-host'],
  allowedSubscribers: ['remote-orders', 'remote-profile', 'shell-host'],
  minMessageVersion: 1,
  maxMessageVersion: 1,
});

const bus = createBus({ appId: 'shell-host', validators, registry });
```

You can also let the registry derive topics and version ranges from your validators instead of hand-listing them (`autoRegisterTopics` never overwrites an explicit `register()` entry):

```typescript
const validators = {
  'person:updated': versionedMessageSchema(StateMessageSchema, 1),
};
const bus = createBus({ appId: 'shell-host', validators, autoRegisterTopics: true });
```

**Bridge access token (anti-injection):** anyone holding a reference to the global `window.__MFE_BRIDGE__` could otherwise call `getBus()` / `tryPublish()` regardless of the `remotes` list. When the host passes an unguessable, cryptographically random token (use `generateAccessToken()`, ≥128 bits) to `createHostBridge`, remotes must present that token before obtaining the bus. The token is held only in a closure (never a readable property on the public handle) and is distributed to legitimate remotes out-of-band (e.g. via the host's federation mount call).

```typescript
const accessToken = generateAccessToken();
createHostBridge({ appId: 'shell-host', bus, remotes: ['remote-orders'], accessToken });

// remote side (Angular):
provideRemotePlatformBus({ accessToken });
// or directly:
const bus = window.__MFE_BRIDGE__.getBus(accessToken);
```

This prevents trivial, random injection. It does **not** replace the full security model: `allowedPublishers` remains a conventional filter (it only stops accidentally sending with the wrong `source`), and cryptographic or runtime ACL protection is still out of scope.

Backend is ALWAYS source of truth for authorization.

## Three types of state

1. Server state (truth)
2. Client cached state
3. UI derived state

Bus is only for coordination, NOT replace API or security.

## When to use

Good fit:
- multiple frameworks
- independent remotes
- backend-driven security
- low coupling

Not enough alone for:
- guaranteed delivery
- complex orchestration
- weak contract discipline teams

## Adapter examples

Angular (host):

- `provideBus` / `provideHostBridge` — `DestroyRef` disposes bus and bridge on teardown
- `injectBus` / `injectHostBridge`
- `BusService`: `publish`, `request`, `messages$`, `observeAll$`, `registerBeforeDeliver`, `dispose`

Angular (remote):

- `provideRemotePlatformBus()` — reads `window.__MFE_BRIDGE__` and provides `BUS_TOKEN`

React:

- `BusProvider`, `HostBridgeProvider`, `useSubscribe`, `usePublish`

Vue:

- `createBusPlugin`, `createHostBridgePlugin`, `useSubscribe`

## Examples workspace

Runnable Module Federation harness under [`examples/`](examples/):

- `host/` — shell with bus + bridge
- `remote-orders/` — federated remote using `tryPublish` and `getBus()`
- `federation-e2e/` — Playwright smoke (CI job `federation-e2e`)

```bash
pnpm install
pnpm --filter @lkovari/microfrontend-platform-communication build
cd examples && pnpm dev
```

Demo messages: `person:updated`, `orders:filters-changed`. See [examples/README.md](examples/README.md).

## NPM Deploy

Publishing targets only the library in [`mfe-platform-communication/`](mfe-platform-communication/) as **`@lkovari/microfrontend-platform-communication`** on the [public npm registry](https://www.npmjs.com/package/@lkovari/microfrontend-platform-communication). The repository root and `examples/` are private and are not published.

### Install pnpm

If `pnpm` is missing or an old standalone install cannot self-update:

```bash
curl -fsSL https://get.pnpm.io/install.sh | sh -
```

Then open a new terminal and check:

```bash
pnpm --version
```

### Build

From the package directory:

```bash
cd mfe-platform-communication
pnpm install
pnpm build
```

`build` runs `rimraf dist` then **tsup** and produces `dist/` (published via `"files"`: `dist`, `README.md`, `LICENSE`).

Optional checks (also run automatically before publish):

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:coverage
pnpm format:check
pnpm export:schemas
```

From the **repository root**:

```bash
pnpm install
pnpm --filter @lkovari/microfrontend-platform-communication build
```

### Publish

Scripts are defined in [`mfe-platform-communication/package.json`](mfe-platform-communication/package.json):

| Script | Purpose |
| --- | --- |
| `build` | Clean and compile `dist/` with tsup |
| `prepublishOnly` | Runs `lint`, `typecheck`, `test`, and `build` automatically before `publish` |
| `release` | `pnpm publish --access public` |

`publishConfig.access` is `public` (required for the scoped package name).

> **Warning:** Before you release, log in to npm via `npm login`.

**Typical release flow:**

1. Bump `version` in `mfe-platform-communication/package.json` (npm rejects duplicate versions). Update [`CHANGELOG.md`](mfe-platform-communication/CHANGELOG.md) if needed.
2. Log in to npm once per machine: `npm login` (you need publish access on the `@lkovari` scope).
3. Publish from the package directory:

```bash
cd mfe-platform-communication
pnpm release
```

Equivalent: `pnpm publish --access public`.

**Dry run** (recommended before a real publish):

```bash
cd mfe-platform-communication
pnpm publish --access public --dry-run
```

`prepublishOnly` still runs unless you pass `--ignore-scripts` (not recommended).

### What is not published

| Location | Role |
| --- | --- |
| Repository root `package.json` | Private workspace orchestration only |
| `examples/` | Private Module Federation demo (local dev / E2E) |
| `src/` | Not in the npm tarball; consumers receive `dist/` only |

**Consumers install:**

```bash
pnpm add @lkovari/microfrontend-platform-communication zod
```

## Issues 1-19 updates (what changed and why)

1. Adapter `onConflict` forwarding: Angular/React/Vue now pass `onConflict` to `createHostBridge`; purpose is consistent bridge conflict behavior across frameworks.
2. Strict request matching: `request()` now resolves only when `response.causationId === request.messageId`; purpose is deterministic request-response correlation.
3. React HostBridgeProvider stability: remotes dependency tracking is stable for equal values; purpose is avoiding unnecessary bridge recreation.
4. React `useSubscribe` handler stability: latest handler is used without resubscribe churn; purpose is runtime stability with inline closures.
5. Angular DI guard errors: BusService and HostBridgeService throw clear provider setup errors; purpose is actionable diagnostics instead of opaque injector failures.
6. Schema/contract drift hardening: contracts are derived from schemas; purpose is reducing schema/type divergence risk.
7. Nullish metadata generation: metadata fallback uses nullish behavior; purpose is preserving valid falsy values.
8. Query contract cleanup: removed phantom `_TResult`; purpose is cleaner and less misleading query typing.
9. `avatarUrl` validation: URL format validation added; purpose is stronger payload correctness.
10. Ack semantics: `AckResult` uses `accepted` discriminant; purpose is explicit acceptance semantics.
11. State patch semantics: patch follows merge-patch style behavior; purpose is predictable and consistent patch application.
12. Sync dispatcher re-entrancy guard: queue flush is re-entrancy-safe; purpose is preventing recursion-related runtime failures.
13. Vue subscription lifecycle: `useSubscribe` subscribes on mounted/unmounted lifecycle; purpose is avoiding premature or leaked subscriptions.
14. HostBridgeService typing: `getBus()` has explicit return type; purpose is API clarity and stronger typing.
15. Angular provider return types: provider helpers return explicit `EnvironmentProviders`; purpose is stronger Angular API typing.
16. TTL coverage: dedicated tests verify expired/invalid/future timestamp behavior; purpose is reliable temporal validation.
17. Root barrel consistency: Angular is not exported from root barrel; purpose is consistent subpath entry strategy.
18. `validationDescriptor` structure validation: known shape is validated; purpose is stricter runtime metadata validation.
19. Response validation + Angular matrix CI: optional response validator in request path and Angular compatibility workflow; purpose is runtime safety and multi-version confidence.
20. TopicRegistry tests + bus integration: ACL and messageVersion window enforced at publish/subscribe; purpose is enterprise policy safety.
21. Dedupe Nack on `tryPublish`: duplicate `messageId` returns `errorCode: 'dedupe'`; purpose is observable dedupe instead of silent drop.
22. `failFastOnDispatchError`: `request()` rejects immediately when publish fails under `onDispatchError`; purpose is avoiding 5s silent timeout trap.
23. ObservabilityAdapter: optional `onPublish` / `onDeliver` / `onError` / `onRequestTimeout` hooks; purpose is SRE-friendly instrumentation.
24. Angular remote API: `provideRemotePlatformBus`, `injectHostBridge`, extended `BusService`; purpose is production Angular integration.
25. Bridge `getSnapshot(stateKey)` when state sync enabled; purpose is remote bootstrap without stale UI.
26. Examples workspace + federation E2E CI: real MF host/remote build and smoke test; purpose is integration regression detection.

## Test list with purpose

### `test/bus.spec.ts`
- `publish/subscribe roundtrip` - verifies base bus delivery path.
- `microtask vs synchronous ordering` - verifies dispatch mode ordering guarantees.
- `subscribe returns Unsubscribe and dispose clears listeners` - verifies unsubscribe and dispose listener cleanup.
- `reentrancy-safe nested publish via queue` - verifies nested publish ordering without loss.
- `sync dispatch handles long re-entrant chains without stack overflow` - verifies re-entrant sync stability under depth.
- `dedupe drops duplicate messageId within window` - verifies deduplication window behavior.
- `validator rejects invalid envelopes` - verifies schema validation on publish.
- `targeted delivery only reaches matching subscriberId on shared bus` - verifies one-target routing.
- `broadcast from host reaches all remotes on shared bus` - verifies host-to-all remotes broadcast.
- `targeted remote-to-host delivery reaches only host subscriber` - verifies remote-to-host targeted direction.
- `supports command messages via runtime publish-subscribe` - verifies command kind runtime path.
- `supports query messages via runtime publish-subscribe` - verifies query kind runtime path.
- `supports user-context messages via runtime publish-subscribe` - verifies user-context kind runtime path.
- `request resolves when response references causationId` - verifies strict causation success path.
- `request times out when response only references correlationId` - verifies correlation-only response is rejected.
- `request times out when response has no matching causationId or correlationId` - verifies unmatched response timeout.
- `request times out when causationId does not match request messageId` - verifies strict causation mismatch timeout.
- `request resolves with first matching response when duplicate responses arrive` - verifies first response wins.
- `onDispatchError captures microtask validation failures` - verifies dispatch error hook behavior.
- `onSubscriberError is invoked when subscribe handler returns a rejected Promise` - verifies async subscriber error routing.
- `onSubscriberError is preferred over onDispatchError for subscribe failures` - verifies subscriber error precedence.
- `logs to console when subscribe fails and no error handlers are set` - verifies fallback error visibility.
- `observeAll forwards sync handler throws to onSubscriberError` - verifies observeAll error pipeline.
- `request validates response when validator is provided` - verifies response schema validation path.
- `TTL rejects expired and invalid timestamps` - verifies TTL rejection for invalid/expired messages.
- `TTL accepts future timestamps and non-expired messages` - verifies TTL acceptance for valid timing.
- `blocks restricted messages by default via the sensitivity policy` - verifies default sensitivity policy denial.
- `allows restricted messages when the default sensitivity policy is disabled` - verifies the `enableDefaultSensitivityPolicy: false` escape hatch.
- `runs a custom policy and composes it with the default sensitivity policy` - verifies custom + default policy composition.
- `throws when publishing a messageName with no registered validator` - verifies the unregistered-topic guard.
- `allows unregistered messageNames when allowUnregisteredMessageNames is true` - verifies the opt-in permissive mode.
- `disposing the bus rejects an in-flight request` - verifies pending requests reject on `dispose()` instead of hanging.
- `resolves concurrent requests independently by causationId` - verifies multi-flight request correlation.
- `sendCommand returns a validation Nack when the command fails schema validation` - verifies command validation error path.
- `sendCommand returns a dedupe Nack for a duplicate command messageId` - verifies command dedupe error path.
- `failPendingRequests rejects an in-flight request and sendCommand wait` - verifies additive pending-request cancellation used by transport switches.

### `test/host-bridge.spec.ts`
- `exposes window.__MFE_BRIDGE__ with versioned handshake` - verifies bridge registration and protocol metadata.
- `tryPublish rejects empty string ids and reports Nack` - verifies invalid inbound metadata handling.
- `tryPublish returns accepted ack for valid messages` - verifies happy-path ack response.
- `restricted sensitivity returns unauthorized Nack` - verifies sensitivity policy enforcement.
- `policy hook runs on publish path` - verifies policy integration.
- `remote-to-remote is host-mediated: separate buses do not cross-deliver` - verifies isolation across independent buses.
- `remote-to-remote works when sharing host bus instance` - verifies host-mediated remote routing on shared bus.
- `default onConflict throws when a valid bridge is already on window` - verifies default conflict policy.
- `onConflict return-existing returns the same handle when options match` - verifies idempotent return-existing behavior.
- `onConflict return-existing throws when remotes differ` - verifies mismatch protection.
- `onConflict replace disposes the previous handle and sets a new bridge` - verifies replace behavior.
- `throws when window has an invalid global and onConflict is throw` - verifies invalid global handling in throw mode.
- `onConflict replace removes invalid value from window and creates a real bridge` - verifies invalid global recovery in replace mode.
- `isValidMfeBridgeHandle rejects plain objects and accepts real handles` - verifies bridge-handle type guard.
- `onConflict return-existing throws when appId differs` - verifies appId mismatch protection in return-existing mode.
- `onConflict return-existing throws when bound to a different bus instance` - verifies bus-instance mismatch protection.
- `onConflict return-existing throws when stateSync options differ` - verifies state-sync option mismatch protection.

### `test/state-sync.spec.ts`
- `applies replace, patch, remove, reset` - verifies core state operation flow.
- `patch performs deep object merge for nested fields` - verifies nested merge behavior.
- `patch follows merge-patch semantics for non-object payloads` - verifies non-object replacement semantics.
- `patch deletes a top-level key when the value is null` - verifies RFC 7396-style `null`-delete at the top level.
- `patch deletes only the targeted nested key when the nested value is null` - verifies scoped nested `null`-delete.
- `patch cannot store a literal null value (replace is required for that)` - verifies `null` cannot be persisted via `patch`.
- `reject-if-stale blocks non-monotonic revisions` - verifies stale revision protection.
- `custom conflict strategy can reject` - verifies extensible conflict strategy handling.

### `test/dedupe.spec.ts`
- `lets a new id pass and drops a repeat within the window` - verifies in-window deduplication.
- `allows the same id again once the window has elapsed since first sighting` - verifies window expiry from first sighting.
- `tracks distinct ids independently` - verifies per-id isolation in the dedupe gate.
- `re-accepts the same messageId after the dedupe window elapses` - verifies bus-level dedupe expiry with fake timers.

### `test/validation.spec.ts`
- `accepts valid envelopes` - verifies baseline schema acceptance.
- `rejects bad uuid` - verifies UUID field enforcement.
- `rejects bad occurredAtUtc` - verifies timestamp format enforcement.
- `rejects missing kind` - verifies required kind discriminator.
- `rejects wrong sensitivity` - verifies allowed sensitivity enum.
- `rejects negative revision for state messages` - verifies revision bounds.
- `ValidationDescriptor metadata validates known structure` - verifies accepted metadata structure.
- `rejects invalid ValidationDescriptor shape` - verifies malformed metadata rejection.
- `rejects invalid avatarUrl values` - verifies avatar URL format rules.

### `test/adapters.spec.ts`
- `Angular BusService wires Observable unsubscribe to bus subscription` - verifies Angular RxJS cleanup.
- `Angular BusService throws readable error when provideBus is missing` - verifies Angular missing-provider diagnostics.
- `Angular HostBridgeService throws readable error when provideHostBridge is missing` - verifies bridge provider diagnostics.
- `React useSubscribe cleans up on unmount` - verifies React unmount cleanup.
- `React HostBridgeProvider does not recreate bridge when remotes values are unchanged` - verifies React bridge stability.
- `React useSubscribe uses the latest inline handler closure after rerender` - verifies React latest closure behavior.
- `Vue useSubscribe cleans up on unmount` - verifies Vue lifecycle cleanup.
- `React BusProvider disposes the bus when the provider unmounts` - verifies React provider bus teardown.
- `Vue createBusPlugin disposes the bus when the app unmounts` - verifies Vue plugin bus teardown.
- `two subscribers on one bus can model remote targeting` - verifies targeting model across subscribers.

### `test/transport/wire-schema.spec.ts`
- `accepts a valid publish envelope` - verifies publish wire shape.
- `accepts a valid ack envelope` - verifies ack wire shape.
- `accepts a valid response envelope` - verifies response wire shape.
- `rejects an envelope missing protocolVersion` - verifies required protocol version.
- `rejects an envelope with an unknown kind` - verifies kind union.
- `rejects an envelope whose messageId is not a UUID` - verifies message identity.
- `rejects extra fields on the wire envelope` - verifies strict envelope schema.
- `keeps message payload fields after parse` - verifies passthrough payload fields.
- `returns true for identical tokens` - verifies `tokensEqual` match.
- `returns false for tokens of different length` - verifies length mismatch.
- `returns false for tokens of the same length but different value` - verifies value mismatch.
- `returns false when the provided token is undefined` - verifies missing token.

### `test/transport/same-origin-transport.spec.ts`
- `T1: child send appears on the parent bus subscriber` - verifies SameOrigin send through the parent bridge.
- `T2: parent publish reaches the child transport onReceive handler` - verifies SameOrigin receive through parent `observeAll`.
- `throws when the parent bridge is missing` - verifies fail-closed missing bridge.
- `throws when the parent bridge is invalid` - verifies fail-closed invalid bridge.
- `does not treat a wrong token tryPublish as success` - verifies unauthorized parent publish is not swallowed.
- `does not call the receive handler after dispose` - verifies SameOrigin teardown.
- `throws a clear error when parentWindow is missing` - verifies missing parent window.

### `test/transport/cross-origin-transport.spec.ts`
- `T3: drops a message whose origin does not match peerOrigin` - verifies origin check.
- `T4: drops a message whose source is not the peer` - verifies source check.
- `T5: drops an invalid schema and still delivers the next valid message` - verifies schema drop without killing the listener.
- `T6: drops a message with the wrong token` - verifies token check.
- `throws when peerOrigin is *` - verifies wildcard origin is rejected.
- `throws when peerOrigin is empty` - verifies empty origin is rejected.
- `drops a message with an unknown protocolVersion` - verifies protocol version drop.
- `passes the exact peerOrigin as the postMessage targetOrigin` - verifies exact target origin.
- `does not deliver events after dispose` - verifies CrossOrigin teardown.
- `does not write the token into console output` - verifies token is not logged.
- `keeps the listener alive after send fails on a non-cloneable payload` - verifies send failure isolation.
- `delivers a structured-clone copy whose content matches the sent payload` - verifies clone identity and content.
- `records structured-clone behavior for an undefined object field` - verifies `undefined` own-property clone behavior.

### `test/transport/switchable-transport.spec.ts`
- `T7: flushes three sends FIFO onto the new transport after switchTo` - verifies outbox order.
- `T8: switchTo the current mode is a no-op and does not dispose the active transport` - verifies same-mode no-op.
- `T9: switching away from CrossOrigin removes the old listener` - verifies listener teardown on switch.
- `keeps the same onReceive handler after switchTo` - verifies handler continuity.
- `reports the current mode from the mode getter` - verifies mode reporting.
- `dispose clears handlers and the active transport` - verifies switchable teardown.
- `propagates a factory error, keeps the outbox, and does not stay paused` - verifies factory failure keeps the previous transport active.
- `does not recreate a transport when dispose runs during switchTo` - verifies dispose during switch.
- `keeps the unsent outbox tail when flush send fails` - verifies leftover outbox retention.
- `does not resend the outbox head when a receive handler sends during flush` - verifies non-reentrant flush.
- `honors a later switchTo issued while another switch is in flight` - verifies serialized switches.

### `test/transport/transport-bus.spec.ts`
- `delivers a child local publish to the host bus subscriber` - verifies child-to-host forwarding.
- `delivers a host publish to the child subscriber` - verifies host-to-child forwarding.
- `T10: delivers the same messageId once when child dedupe is enabled` - verifies remote dedupe.
- `T11: does not send a remotely received message back on the transport` - verifies echo suppression.
- `T12: resolves request and sendCommand across the transport` - verifies request/ack over transport.
- `T13: rejects a pending request during switchTo with a retriable delivery error` - verifies switch-time pending reject and retry.
- `does not deliver a remote message rejected by host policy` - verifies receiving-bus policy.
- `does not deliver a remote message rejected by the host registry` - verifies receiving-bus registry.
- `rejects a restricted remote message with the default sensitivity policy` - verifies sensitivity on the receiver.
- `stops observer and transport handlers after dispose` - verifies transport bus teardown.
- `does not fail pending requests when switchTo stays on the same mode` - verifies same-mode switch keeps waiters.
- `republishes requested state snapshots after switchTo` - verifies state resync.
- `restores the original switchTo after transport bus dispose` - verifies switch wrapper restore.
- `documents that transport bus requires dedupe to collapse a repeated remote messageId` - verifies required dedupe wiring.
- `forwards a reused messageId after a deduped remote echo and the dedupe window` - verifies a deduped remote id is not retained after the window.
- `does not echo a duplicate remote messageId under microtask dispatch` - verifies echo suppression survives a duplicate remote delivery before microtask flush.

### `test/transport/cross-origin.integration.spec.ts`
- `I1: CrossOrigin publish round-trips between host and child transport buses` - verifies two-peer CrossOrigin round-trip.
- `SameOrigin parent-child round-trip uses the parent bridge` - verifies SameOrigin integration path.
- `does not register a message listener when TransportMode is unset` - verifies default path creates no transport listener.

## Tech Information

| Technology | Role | Website |
| --- | --- | --- |
| WHATWG DOM Standard | Runtime bus backbone — `EventTarget`, `CustomEvent`, `Event` for in-process pub/sub messaging | [dom.spec.whatwg.org](https://dom.spec.whatwg.org/) |
| W3C Web Messaging | CrossOrigin transport — `window.postMessage` and structured clone across browsing contexts | [w3.org/TR/webmessaging](https://www.w3.org/TR/webmessaging/) |
| TypeScript | Primary language, ES2022 target; `strict` plus `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `verbatimModuleSyntax`, `isolatedModules`, `forceConsistentCasingInFileNames` | [typescriptlang.org](https://www.typescriptlang.org/) |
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

## Future improvements

Item 1 shipped in `0.4.0`. Remaining items are forward-looking; the public API and behavior described elsewhere in this document are the source of truth for the current release.

### 1. Switchable messaging transport (runtime configuration) — implemented in 0.4.0

Implemented. See [Multi-origin transport](#multi-origin-transport).

- **Default:** WHATWG `EventTarget` / `CustomEvent` when `TransportMode` is unset.
- **SameOrigin:** parent bridge `tryPublish` + `observeAll` for same-origin iframes.
- **CrossOrigin:** `window.postMessage` with exact `peerOrigin`, structured clone, and fail-closed receive checks.

`publish` / `subscribe` / `request` / `sendCommand` stay the same. `MessageChannel`, `BroadcastChannel`, and worker transports remain out of scope.

### 2. Extract contracts and schemas into a dedicated library

The message contracts (`src/contracts`), Zod schemas (`src/schemas`), and shared types currently ship inside this runtime package. The plan is to **extract them into a separate, standalone library** (for example `@lkovari/microfrontend-platform-contracts`) that:

- can be depended on by producers and consumers **without** pulling in the bus/runtime,
- is **versioned independently** (its own SemVer + contract-snapshot governance), so contract evolution is decoupled from runtime changes,
- aligns with the `model-*` / `contracts-*` library role and keeps cross-microfrontend coupling minimal.

The runtime package would then depend on this contracts library, preserving the current public exports for backward compatibility.

### 3. MessageChannel / MessagePort transport — future improvement

Not implemented in `0.4.0`. CrossOrigin currently uses `window.postMessage({ token, env }, peerOrigin)`.

`MessageChannel` is not required for the current host ↔ iframe topology. It becomes justified when the token and later bus messages should leave the global `window` `message` event, or when a worker / multiple dedicated channels must be handled. In the cross-origin case the `MessagePort` still has to be transferred with `postMessage` first. See [Why CrossOrigin uses `postMessage` and not `MessageChannel`](#why-crossorigin-uses-postmessage-and-not-messagechannel).

## Appendix: Web Messaging Standards — WHATWG DOM vs W3C Web Messaging

Two web platform standards provide browser-native messaging primitives relevant to microfrontend communication. This project uses both: WHATWG DOM for the default and SameOrigin paths, and W3C `postMessage` for CrossOrigin transport. This section explains both and when each is practical.

### WHATWG DOM Standard — `EventTarget` + `CustomEvent`

| | |
| --- | --- |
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
| --- | --- |
| `new EventTarget()` | `src/core/bus.ts` — single bus instance backbone |
| `new CustomEvent<MessageBase>(type, { detail })` | `src/core/bus.ts` — message envelope for dispatch |
| `target.addEventListener(type, listener)` | `src/core/bus.ts` — `subscribe()` and `observeAll()` |
| `target.removeEventListener(type, listener)` | `src/core/bus.ts` — `unsubscribe` callbacks and `dispose()` |
| `target.dispatchEvent(event)` | `src/core/bus.ts` — message delivery |
| `event instanceof CustomEvent` | `src/core/bus-event.ts` — event type guard |
| `queueMicrotask(fn)` | `src/core/dispatcher.ts` — microtask dispatch mode |
| `crypto.randomUUID()` | `src/core/host-bridge.ts` — message id generation |

### W3C Web Messaging — `postMessage`, `MessageChannel`, `BroadcastChannel`

| | |
| --- | --- |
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

**Usage in this project:**

The default path and the explicit SameOrigin transport still use WHATWG `EventTarget` / `CustomEvent` and pass object references. CrossOrigin transport uses W3C `window.postMessage` so a host and a remote in different browsing contexts can exchange the same bus messages. The browser structured-clones `{ token, env }`; the library does not add a JSON codec. `MessageChannel`, `MessagePort`, and `BroadcastChannel` are not used. Receive checks are origin, source, Zod, token, and `protocolVersion`. See [Multi-origin transport](#multi-origin-transport) and [Why CrossOrigin uses `postMessage` and not `MessageChannel`](#why-crossorigin-uses-postmessage-and-not-messagechannel).

### Comparison summary

| Concern | WHATWG DOM (`EventTarget` + `CustomEvent`) | W3C Web Messaging (`postMessage` / `MessageChannel`) |
| --- | --- | --- |
| Scope | Same JavaScript realm (same page, same thread) | Cross-origin, cross-window, cross-worker |
| Serialization | None — passes object references directly | Structured clone (deep copy, no functions) |
| Performance | Zero-copy, synchronous or microtask delivery | Structured clone overhead per message |
| Type safety | `CustomEvent<T>.detail` preserves typed objects | Loses type information through structured clone |
| Complexity | Minimal — browser-native, no setup | Origin checks, port management, channel lifecycle |
| iframe support | No — cannot cross browsing contexts | Yes — designed for cross-context communication |
| Used in this project | Yes — default bus runtime and SameOrigin transport | Yes — CrossOrigin transport (`postMessage` only) |

## License

MIT


