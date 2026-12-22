# Ajánlott üzenetküldési technológia a platform kommunikációs könyvtárhoz

Ez a dokumentum a `@lkovari/microfrontend-platform-communication` **0.4.0** állapotához igazított ajánlásokat írja le.

A könyvtár továbbra is **host által vezérelt**. Az alapértelmezett út egy megosztott bus példány (`window.__MFE_BRIDGE__`), ahol a remote-ok Module Federation segítségével épülnek be a host-ba (egy dokumentum / egy realm). Az alap **WHATWG DOM** (`EventTarget` + `CustomEvent`), Zod validációval, deduplikációval, policy-vel és request/response koordinátorral.

A 0.4.0 ehhez egy **opcionális transport réteget** ad. Ha a hívó nem állít be `TransportMode`-ot, a régi in-process út fut. Ha a host és a remote külön browsing contextben van, a hívó explicit `SameOrigin` vagy `CrossOrigin` transportot hoz létre. A busz publikus API-ja (`publish`, `attemptPublish`, `sendCommand`, `request`, `subscribe`, `observeAll`) nem változik.

## Lényeg

- **Alapértelmezett, azonos oldalon futó Module Federation:** tartsd meg a **WHATWG DOM `EventTarget` / `CustomEvent`** megoldást. `TransportMode` nélkül ez fut.
- **Azonos originű iframe, ha a parent bridge olvasható:** a 0.4.0 **SameOrigin** transportja. Közvetlen `parent.__MFE_BRIDGE__.tryPublish` és parent bus `observeAll`. Nincs `postMessage`.
- **Cross-origin iframe:** a 0.4.0 **CrossOrigin** transportja. **`window.postMessage({ token, env }, peerOrigin)`**, structured clone, fail-closed fogadás. **`MessageChannel` nincs implementálva.**
- **Azonos eredetű, több fül:** **BroadcastChannel** továbbra is a hiányzó kiegészítés. A 0.4.0 ezt nem adja.
- Minden más helyzetfüggő, és **nem** helyettesítheti az alap bus-t.

## Miért marad az `EventTarget` / `CustomEvent` az alapértelmezett

A könyvtár default esetben a remote-okat **egy dokumentumban / egy realm-ben** futtatja (Module Federation a host oldalra). Erre:

- Szinkron vagy microtask, memórián belüli, szerializáció nélküli kézbesítés — nincs structured-clone költség, élő objektumreferenciák adhatók át.
- Nincs origin / handshake / port huzalozás.
- Illeszkedik a meglévő `deliver()` / `subscribe()` implementációhoz, és tisztán együttműködik a Zod validációval, a deduplikációval, a policy-vel és a request/response koordinátorral.
- A `provideBus`, `provideHostBridge` és `provideRemotePlatformBus` nem kap kötelező transport opciót. A `provideRemotePlatformBus` 0.4.0-ban same-window marad.

Minden más opció szerializációt, aszinkron ugrásokat vagy koordinációs bonyolultságot ad hozzá, ami az egydokumentumos esetben felesleges. Maradjon ez az alapértelmezett.

## A 0.4.0 transport réteg

A `src/transport` a `src/core` mellett ül. A core marad a default runtime. A transport opt-in.

Publikus mód:

```ts
type TransportMode = 'SameOrigin' | 'CrossOrigin';
```

Import a gyökércsomagból vagy a `@lkovari/microfrontend-platform-communication/transport` belépési pontról.

| Forgatókönyv | Út | Technológia | Másolás | Kézbesítés |
| --- | --- | --- | --- | --- |
| Azonos ablakú Module Federation | Default, nincs `TransportMode` | WHATWG `EventTarget` + `CustomEvent` | Nincs — objektumreferencia | Szinkron vagy microtask, azonos JS realm |
| Azonos originű iframe | Explicit `SameOrigin` | Parent `tryPublish` + parent bus `observeAll` | Nincs — objektumreferencia | Azonos originű közvetlen hívás; fogadás `observeAll`-lal |
| Cross-origin iframe | Explicit `CrossOrigin` | W3C `window.postMessage` | Böngészős structured clone | Aszinkron |

A módválasztás mindig explicit. A könyvtár nem találgat a `window.parent.location` alapján.

### SameOrigin transport

Akkor használd, ha a remote iframe originje megegyezik a hostéval, ezért a `window.parent.__MFE_BRIDGE__` olvasható.

- Küldés: `createSameOriginTransport({ parentWindow, token })` meghívja a `parent.__MFE_BRIDGE__.tryPublish(message, token)` metódust.
- Ha a parent bridge hiányzik vagy érvénytelen, a konstruktor hibát dob.
- Fogadás: a transport a parent bus `observeAll` feliratkozását használja. A parent publish objektumreferenciaként érkezik.
- Nincs `postMessage`, nincs structured clone.

### CrossOrigin transport

Akkor használd, ha az iframe originje eltér a hostétól.

Küldés:

1. Zod ellenőrzi a `WireEnvelope` objektumot.
2. `peer.postMessage({ token, env }, peerOrigin)`.
3. A `peerOrigin` pontos. Üres string vagy `'*'` hibát dob, listener nélkül.
4. A böngésző structured clone-t csinál. A könyvtár nem futtat saját JSON kört.
5. A kézbesítés aszinkron.

Fogadás a `window` `message` listenerben:

1. `event.origin === peerOrigin`
2. `event.source === peer`
3. Zod: `{ token, env }` és `WireEnvelope`
4. `tokensEqual`
5. `protocolVersion === 1`
6. Helyi `attemptPublish`; a fogadó buszon újra Zod, policy, registry, TTL, dedupe

Sikertelen ellenőrzés eldobja az üzenetet. A listener életben marad. A token nem kerül logba.

### Mikor lenne indokolt a `MessageChannel`

A jelenlegi 0.4.0 topológiához a `MessageChannel` nem kötelező. Indokolt viszont néhány konkrét esetben, főleg izoláció és workerek miatt.

A mostani CrossOrigin út host ↔ iframe ablak. Ehhez a `window.postMessage({ token, env }, peerOrigin)` elég: van pontos origin, van `event.origin` és `event.source` ellenőrzés, és a böngésző structured clone-t csinál. A `MessageChannel` ugyanezt a structured clone-t használná, tehát önmagában nem gyorsabb, és a típust sem őrzi meg jobban.

**Mikor lenne indokolt**

- A token és a buszüzenet ne a globális `window` `message` eseményen menjen. Ma bármely, ugyanazon az ablakon ülő `message` listener láthatja a `{ token, env }` csomagot. A `MessagePort` dedikált, kétvégű csatorna: a handshake után a további forgalom nem jelenik meg a globális `message` eseményen.
- Worker vagy több független csatorna. Workerrel a `MessagePort` a természetes API. Ha ugyanazon két ablak között több, egymástól elválasztott busz kellene, a portok ezt tisztábban adják, mint a közös `window` listener.
- Több remote, külön csatornával. Ha később sok iframe lesz, és mindegyiknek saját, átadott portja van, kevesebb a globális `message` zaj.

**Mikor nem indokolt**

- Egy host és egy iframe, a mostani ellenőrzésekkel.
- Azonos oldalon futó Module Federation: ott az `EventTarget` a helyes default.
- Azonos originű iframe, ahol a parent bridge olvasható: ott a SameOrigin transport clone nélkül megy.

Fontos korlát: cross-origin esetben a `MessageChannel` nem váltja ki a `postMessage`-et. A `MessagePort`-ot először úgyis `postMessage`-dzsel kell átadni a másik originnek. Utána lehet a buszforgalmat a portra tenni.

Összefoglalva: a 0.4.0 iframe-buszához a `postMessage` helyes és elég. A `MessageChannel` akkor válik indokolttá, ha a tokent és a további üzeneteket le akarod venni a globális `window` `message` eseményről, vagy workert / több dedikált csatornát kell kezelni.

**Future improvement:** a `MessageChannel` / `MessagePort` transport a 0.4.0-ban nincs implementálva. Későbbi bővítésként van megjelölve.

### Switchable transport és transport bus

- `createSwitchableTransport({ factories, initialMode })` — `switchTo(mode): Promise<void>`. Azonos módú váltás no-op. Valódi váltáskor a küldések FIFO outboxba kerülnek, az új transport létrejön, a régi dispose-olódik, majd az outbox kiürül.
- `createTransportBus({ local, transport, resyncState? })` — a helyi buszt wrappeli. A helyi buszon a dedupe kötelező. A távolról jött üzenetet nem küldi vissza a peernek.
- Váltáskor a pending `request` / `sendCommand` `BusValidationError` `delivery` hibával elbukik: `transport switched; retry the request`. Új `messageId`-val kell újrapróbálni.
- `resyncState` opcionális. A fogadó oldalt kell először átváltani, utána a küldőt.

## Az alternatívák rangsorolása a 0.4.0 után

### 1. szint — a 0.4.0-ban már megvan, vagy a következő valós hiány

- **`EventTarget` / `CustomEvent`** — default, kész.
- **SameOrigin iframe transport** — kész, parent bridge, `postMessage` nélkül.
- **CrossOrigin `postMessage`** — kész. Ez a cross-origin iframe út. Nem `MessageChannel`.
- **BroadcastChannel** — továbbra is a legjobb hiányzó kiegészítés **azonos eredetű, külön fülek/ablakok** esetére. Natív pub/sub, nincs központi koordinátor, nincs port handshake. A 0.4.0 nem implementálja.

### 2. szint — csak ha konkrét nem-funkcionális igény merül fel

- **`MessageChannel` / `MessagePort`** — **future improvement**. A 0.4.0 nem implementálja. Akkor indokolt, ha a tokent és a további üzeneteket le kell venni a globális `window` `message` eseményről, vagy workert / több dedikált csatornát kell kezelni. Cross-origin iframe-hez a 0.4.0 `postMessage` útja elég. A portot cross-origin esetben úgyis `postMessage`-dzsel kell átadni.
- **SharedWorker** — csak akkor hasznos, ha *egyetlen mérvadó broker* kell több fülön át, vagy ha a bus munkáját a fő szálról le akarod terhelni. A 0.4.0 nem adja.
- **Service Worker + Clients API** — csak akkor indokolt, ha az üzeneteknek **túl kell élniük a navigációkat**, vagy hálózattal/cache-sel kell koordinálniuk. Gyenge általános célú bus.

### 3. szint — kerülendő üzenetküldési transzportként

- **`localStorage` `storage` esemény** — esetlen, csak szöveg, folyamatos property-mutációt igényel. Csak tartalék jelzésként elfogadható, elsődleges bus-ként nem.
- **IndexedDB** — **állapottároló, nem üzenettranszport**. Háttértárolóként szolgálhat a `StateSyncCoordinator` számára tartós pillanatképekhez, de nem üzenetküldési csatorna. Eseményekhez ne használd.
- **Egyszerű megosztott memóriareferenciák** — a megosztott bus már gyakorlatilag lefedi; nem kell tovább formalizálni.
- **W3C Messaging API (`/TR/messaging/`)** — SMS/MMS, megszűnt specifikáció, nincs böngésző-támogatás. Microfrontend busznak alkalmatlan.

## Ajánlott stratégia: egy modell, cserélhető transportok

A 0.4.0 ezt a stratégiát részben megvalósította. A busz típusos API-ja változatlan. A transport cserélhető, de a választék ma két mód: `SameOrigin` és `CrossOrigin`. A default út transport objektum nélkül fut.

```text
Contracts + Zod + Policy + Dedupe + Request/Response   <- változatlan üzenetküldési modell
                     |
        Default: EventTarget a helyi buszon
                     |
        Opcionális transport (0.4.0)
        +------------------+----------------------+
   SameOrigin iframe     CrossOrigin iframe     (később: BroadcastChannel,
   parent bridge         postMessage             MessageChannel, worker)
```

Konkrét lépések a 0.4.0-hoz:

1. **Tartsd meg az `EventTarget` / `CustomEvent` megoldást alapértelmezettként** a `bus.ts`-ben. Ne kapcsold be a transportot, ha minden remote a host oldalán fut.
2. Azonos originű iframe-hez használd a `createSameOriginTransport` + `createTransportBus` párost. A parent bridge-nek léteznie kell.
3. Cross-origin iframe-hez használd a `createCrossOriginTransport` + `createTransportBus` párost, pontos `peerOrigin`-nel, soha `'*'` értékkel.
4. Ha ugyanaz az iframe dokumentum SameOriginből CrossOriginbe vált, használd a `createSwitchableTransport` `switchTo` metódusát. Origin-navigáció újratölti a child dokumentumot; az új dokumentumnak rögtön `CrossOrigin`-ben kell indulnia.
5. A tokent a host adja, out-of-band. Soha ne kerüljön URL query-be.
6. A **BroadcastChannel** adapter továbbra is a következő hatókör-bővítés, ha több fül kell. A **MessageChannel** csak akkor, ha dedikált port kell.
7. Az **IndexedDB**-t kizárólag a state sync opcionális tartós háttértárolójaként kezeld, soha ne eseménycsatornaként.

A fogyasztó alkalmazások iframe UI-ja a 0.4.0-ban nem része a library release-nek. A `provideRemotePlatformBus` same-window marad. Az iframe bekötést a hívó a transport API-val végzi.

## Topológiai puska

| Topológia | Ajánlott / 0.4.0 állapot |
| --- | --- |
| Remote-ok egy host oldalon (Module Federation, egy dokumentum) | **WHATWG DOM `EventTarget` / `CustomEvent`** — default, kész |
| Azonos originű iframe, parent bridge olvasható | **SameOrigin transport** — `tryPublish` + `observeAll`, kész |
| Cross-origin iframe | **CrossOrigin transport** — `window.postMessage`, kész. `MessageChannel` nincs |
| Azonos eredetű, több fül/ablak | **BroadcastChannel** (vagy SharedWorker brokerként) — 0.4.0-ban nincs |
| Worker kommunikáció | **`MessagePort`** — 0.4.0-ban nincs |
| Szerver által vezérelt, remote-ok közötti események | **WebSocket / SSE** adapter a Host Bridge-be — 0.4.0-ban nincs |
| Tartós megosztott állapot | **IndexedDB** a `StateSyncCoordinator` háttértárolójaként (nem eseményekhez) |
