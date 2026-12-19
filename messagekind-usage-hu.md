# A `MessageKind` használata a gyakorlatban

Ez a dokumentum részletesen, valós példákkal mutatja be, hogyan használd a
`@lkovari/microfrontend-platform-communication` könyvtár `MessageKind` típusát egy
mikrofrontend (MFE) architektúrában.

---

## Áttekintés

A `MessageKind` egy zárt Zod-`enum`, öt értékkel, és a busz (`createBus`) ténylegesen
**eltérően viselkedik** mindegyiknél. A dokumentum végigveszi:

- **Mi az a `MessageKind`** – a közös boríték (`MessageBase`) mezői és hogy a `kind`
  nem puszta konvenció.
- **Döntési tábla** – melyik kind-ot mikor válaszd.
- **Közös beállítás** – `createBus()` host oldalon, `bridge.getBus()` remote oldalon.
- **Mind az 5 kind külön fejezetben**, valós MFE-szituációval és teljes kódpéldával:
  - `event` → szűrő változott (tűzd-és-felejtsd, `bus.publish`)
  - `command` → szerveroldali export indítása ACK-val (`bus.sendCommand`,
    `causationId` nyugtázás)
  - `query` → profil-összegzés lekérése válasz-validátorral (`bus.request`,
    `expectedResult`)
  - `state` → kiválasztott személy szinkronizálása `replace`/`patch` +
    revíziókezeléssel
  - `user-context` → bejelentkezett felhasználó megjelenítési kontextusa
    (`UserContext` payload)
- **Angular integráció** (`BusService.sendCommand`).
- **Buktatók/jó tanácsok** (fogadáskori validáció, `causationId`, `restricted`
  tiltás, revízió-monotonitás, verziózás).

---

## 1. Mi az a `MessageKind`?

A `MessageKind` egy zárt halmaz (Zod `enum`), amely megmondja, **milyen természetű**
egy üzenet, és ezért **hogyan kell a busznak és a host-nak kezelnie**. Öt érték van,
ennyi és nem több:

```ts
// src/schemas/message-base.schema.ts
export const MessageKindSchema = z.enum([
  'event',
  'command',
  'query',
  'state',
  'user-context',
]);
```

TypeScript oldalon:

```ts
// src/contracts/message-base.ts
export type MessageKind = z.infer<typeof MessageKindSchema>;
```

Minden üzenet közös **boríték** (envelope) mezőket örököl a `MessageBaseSchema`-ból:

| Mező | Szerep |
| --- | --- |
| `messageName` | Logikai topic neve, pl. `orders:filters-changed`. Erre iratkozol fel. |
| `messageVersion` | Pozitív egész verziószám a szerződés (contract) verziózásához. |
| `messageId` | UUID, az adott üzenet egyedi azonosítója. |
| `correlationId` | UUID, egy üzleti folyamat összes üzenetét összeköti. |
| `causationId` | Opcionális UUID: melyik üzenet **váltotta ki** ezt (válaszoknál kötelező logikailag). |
| `source` | Ki küldte (pl. `remote-orders`). |
| `target` | Opcionális címzett; ha kitöltöd, csak az az előfizető kapja meg. |
| `occurredAtUtc` | ISO-8601 időbélyeg offszettel. |
| `kind` | **A `MessageKind` érték** – ez a dokumentum tárgya. |
| `sensitivity` | `public` \| `internal` \| `restricted`. A `restricted` alapból tiltott a buszon. |
| `validationDescriptor` | Opcionális, deklaratív validációs leírás. |

> Fontos: a busz **nem** „konvencióként” kezeli a `kind` mezőt. A kind-specifikus
> mezők (`ackTimeoutMs`, `timeoutMs`, `expectedResult` stb.) tényleges viselkedést
> váltanak ki a `createBus()` által visszaadott busz műveleteiben.

---

## 2. Mikor melyik kind-ot válaszd? (gyors döntési tábla)

| Kérdés | Válaszd ezt |
| --- | --- |
| „Történt valami, szóljatok, akit érdekel.” (nem várok választ) | `event` |
| „Csinálj meg valamit, és nyugtázd, hogy átvetted.” | `command` |
| „Adj vissza egy adatot, megvárom a választ.” | `query` |
| „Ez a megosztott állapot, tartsuk szinkronban revízióval.” | `state` |
| „Itt a bejelentkezett felhasználó megjelenítési/útválasztási kontextusa.” | `user-context` |

---

## 3. Közös beállítás minden példához

Minden példa feltételezi, hogy van egy busz példányod. A host (shell) így hozza létre:

```ts
import {
  createBus,
  EventMessageSchema,
  CommandMessageSchema,
  QueryMessageSchema,
  StateMessageSchema,
  UserContextMessageSchema,
} from '@lkovari/microfrontend-platform-communication';

const bus = createBus({
  appId: 'shell-host',
  dispatch: 'microtask',
  dedupe: { enabled: true, windowMs: 5000 },
  validators: {
    'orders:filters-changed': EventMessageSchema,
    'orders:export': CommandMessageSchema,
    'profile:get-summary': QueryMessageSchema,
    'person': StateMessageSchema,
    'auth:user-context': UserContextMessageSchema,
  },
});
```

A remote oldal a globális híd (bridge) felől kapja meg a buszt:

```ts
const bridge = window.__MFE_BRIDGE__;
const bus = bridge.getBus();
```

A példákban használt segédfüggvény az ismétlődő boríték kitöltésére (csak a
dokumentáció olvashatósága kedvéért):

```ts
function baseEnvelope(source: string) {
  const id = crypto.randomUUID();
  return {
    messageId: id,
    correlationId: crypto.randomUUID(),
    source,
    occurredAtUtc: new Date().toISOString(),
    sensitivity: 'internal' as const,
  };
}
```

> A host híd (`createHostBridge` / `bridge.tryPublish`) képes a hiányzó metaadatokat
> (`messageId`, `correlationId`, `occurredAtUtc`) automatikusan kitölteni, így a
> remote-oknak gyakran csak a domain-mezőket kell megadniuk.

---

## 4. `event` — „valami megtörtént”

**Mire jó:** tűzd-és-felejtsd (fire-and-forget) értesítés. Nincs beépített
válaszcsatorna. Akit érdekel, feliratkozik és reagál.

A séma plusz mezői:

| Mező | Szerep |
| --- | --- |
| `eventKind` | Nem üres string, az esemény altípusa. |
| `payload` | Tetszőleges adat az előfizetőknek. |

### Valós helyzet: a felhasználó átállította a rendelési szűrőket

Az `orders` remote-ban átállítják a szűrőt. Erről értesülnie kell a `dashboard`
remote-nak (frissítse a grafikont), de **nem várunk visszaigazolást**.

Küldő oldal (`remote-orders`):

```ts
bus.publish({
  ...baseEnvelope('remote-orders'),
  messageName: 'orders:filters-changed',
  messageVersion: 1,
  kind: 'event',
  eventKind: 'orders.filters.changed',
  payload: {
    status: 'open',
    from: '2026-01-01',
    to: '2026-03-31',
  },
});
```

Fogadó oldal (`remote-dashboard`) — mindig validálj a feldolgozás előtt:

```ts
import { z } from 'zod';
import { EventMessageSchema } from '@lkovari/microfrontend-platform-communication';

const FiltersChangedSchema = EventMessageSchema.extend({
  payload: z.object({
    status: z.enum(['open', 'closed', 'all']),
    from: z.string(),
    to: z.string(),
  }),
});

const unsubscribe = bus.subscribe(
  'orders:filters-changed',
  (message) => {
    const parsed = FiltersChangedSchema.safeParse(message);
    if (!parsed.success) {
      return;
    }
    reloadChart(parsed.data.payload);
  },
  { subscriberId: 'remote-dashboard' },
);
```

**Tipikus események:** szűrő változott, navigáció befejeződött, feature flag frissült,
egy remote „kész/betöltődött” jelzése.

---

## 5. `command` — „csinálj meg valamit, és nyugtázd”

**Mire jó:** felszólító (imperatív) művelet, amit a host vagy egy másik résztvevő
hajt végre. A `bus.sendCommand(command)` elküldi a parancsot és **megvárja a
nyugtázást** (ACK): a busz arra a válaszüzenetre vár, amelynek `causationId`-ja
megegyezik a parancs `messageId`-jával, az `ackTimeoutMs`-en belül (alapból 5000 ms).
Az eredmény `Ack` vagy `Nack`.

> **Kötelező korrelációs szabály (C-02).** A nyugtázó/válaszoló félnek a
> válaszüzenet `causationId`-ját **pontosan** a parancs `messageId`-jára kell
> állítania. Ez nem opcionális konvenció: a busz futásidőben ellenőrzi, és a
> nem egyező válaszokat elutasítja. Ugyanez érvényes a `query` válaszokra is.

A séma plusz mezői:

| Mező | Szerep |
| --- | --- |
| `commandName` | A parancs neve. |
| `payload` | A művelet argumentumai. |
| `ackTimeoutMs` | Opcionális ACK-várakozás `sendCommand()`-nál (alapból 5000 ms). |

### Valós helyzet: indíts el egy szerveroldali exportot

A `remote-orders` megkéri a host-ot, hogy indítson el egy CSV exportot, és tudni
akarja, hogy a host **átvette-e** a parancsot.

Küldő oldal:

```ts
const result = await bus.sendCommand({
  ...baseEnvelope('remote-orders'),
  messageName: 'orders:export',
  messageVersion: 1,
  kind: 'command',
  commandName: 'orders.export.csv',
  ackTimeoutMs: 3000,
  payload: { filterId: 'open-q1', format: 'csv' },
});

if (result.accepted) {
  showToast('Az export elindult.');
} else {
  showError(`Nem sikerült: ${result.errorCode} – ${result.message}`);
}
```

Fogadó/feldolgozó oldal (a host vagy egy felelős remote). A nyugtázás úgy történik,
hogy egy olyan üzenetet publikálsz vissza, amelynek `causationId`-ja a parancs
`messageId`-ja:

```ts
bus.subscribe(
  'orders:export',
  (message) => {
    startExportJob(message.payload);

    bus.publish({
      ...baseEnvelope('shell-host'),
      messageName: 'orders:export-accepted',
      messageVersion: 1,
      kind: 'event',
      eventKind: 'orders.export.accepted',
      correlationId: message.correlationId,
      causationId: message.messageId,
      payload: { jobId: crypto.randomUUID() },
    });
  },
  { subscriberId: 'shell-host' },
);
```

> Ha csak el akarod indítani a parancsot visszaigazolás nélkül, használhatod a sima
> `bus.publish(command)`-ot is – az tűzd-és-felejtsd marad.

**Tipikus parancsok:** navigáció kérése, host-oldali művelet indítása, másik remote
frissítésének kérése.

---

## 6. `query` — „adj vissza egy adatot, megvárom”

**Mire jó:** információ kérése, ahol **válasz-alakot** vársz. A `bus.request(query)`
publikál és megvárja a választ. Ha nem adsz explicit `timeoutMs` argumentumot, a busz
az üzenet saját `timeoutMs` mezőjére esik vissza (majd a 5000 ms alapértékre). Ha
megadod az `expectedResult`-ot és **nem** adsz át válasz-validátort, a busz
ellenőrzi, hogy a válasz `messageName`-je megegyezik-e az `expectedResult`-tal.

A séma plusz mezői:

| Mező | Szerep |
| --- | --- |
| `queryName` | A lekérdezés neve. |
| `payload` | A lekérdezés bemenete. |
| `expectedResult` | Opcionális várt válasz-`messageName`. |
| `timeoutMs` | Opcionális várakozás, ha `request()`-nél nincs explicit timeout. |

### Valós helyzet: kérd le a profil-összegzést a profil remote-tól

A `remote-orders` meg akarja jeleníteni a megrendelő nevét, de az adat a
`remote-profile`-nál van.

Küldő oldal — válasz-validátorral (ez a legbiztonságosabb minta):

```ts
import { z } from 'zod';
import { EventMessageSchema } from '@lkovari/microfrontend-platform-communication';

const ProfileSummarySchema = EventMessageSchema.extend({
  messageName: z.literal('profile:summary'),
  payload: z.object({
    userId: z.string(),
    displayName: z.string(),
    tier: z.enum(['free', 'pro', 'enterprise']),
  }),
});

const response = await bus.request(
  {
    ...baseEnvelope('remote-orders'),
    messageName: 'profile:get-summary',
    messageVersion: 1,
    kind: 'query',
    queryName: 'profile.get-summary',
    expectedResult: 'profile:summary',
    timeoutMs: 4000,
    payload: { userId: 'u-123' },
  },
  undefined,
  ProfileSummarySchema,
);

renderCustomer(response.payload.displayName);
```

Válaszadó oldal (`remote-profile`). A válasz `causationId`-jának **kötelezően** a
kérés `messageId`-jával kell egyeznie, különben a busz elutasítja a választ:

```ts
bus.subscribe(
  'profile:get-summary',
  (message) => {
    const summary = loadSummary(message.payload.userId);

    bus.publish({
      ...baseEnvelope('remote-profile'),
      messageName: 'profile:summary',
      messageVersion: 1,
      kind: 'event',
      eventKind: 'profile.summary',
      correlationId: message.correlationId,
      causationId: message.messageId,
      payload: summary,
    });
  },
  { subscriberId: 'remote-profile' },
);
```

**Tipikus lekérdezések:** megosztott UI- vagy host-állapot olvasása mutáció nélkül,
egy konfiguráció vagy képesség pillanatképének lekérése.

---

## 7. `state` — „megosztott állapot revízióval”

**Mire jó:** kulcs alá szinkronizált megosztott állapot, explicit revíziókkal és egy
operációval, amely megmondja, **hogyan** kell a payloadot alkalmazni. Ha a host híd
state sync-je be van kapcsolva, ez a modell illeszkedik hozzá.

A séma plusz mezői:

| Mező | Szerep |
| --- | --- |
| `stateKey` | Az állapot-szelet azonosítója (pl. `person`). |
| `operation` | `replace` \| `patch` \| `remove` \| `reset`. |
| `revision` | Nemnegatív egész; `stateKey`-enként monoton az optimista konkurenciához. |
| `payload` | Az állapotérték vagy a delta, az operációtól függően. |

Az operációk jelentése:

| Operáció | Jelentés |
| --- | --- |
| `replace` | A `stateKey` teljes értékét lecseréli a `payload`-ra. |
| `patch` | Rekurzív (mély) merge-patch: a beágyazott objektumok kulcsonként összefésülődnek, és a `null` érték **törli** az adott kulcsot (RFC 7396 jellegű). Literál `null` tárolásához használj `replace`-t. |
| `remove` | Törli a `stateKey` értékét. |
| `reset` | Visszaállítja a kezdeti/alapértelmezett állapotot. |

### Valós helyzet: a kiválasztott személyt minden remote ugyanúgy lássa

A host birtokolja a `person` állapotot. Amikor a `remote-people`-ben kiválasztanak
egy személyt, a teljes objektumot `replace`-szel publikálja, a revíziót növelve.

```ts
let personRevision = 0;

function selectPerson(person: { id: string; name: string; email: string }) {
  personRevision += 1;

  bus.publish({
    ...baseEnvelope('remote-people'),
    messageName: 'person',
    messageVersion: 1,
    kind: 'state',
    stateKey: 'person',
    operation: 'replace',
    revision: personRevision,
    payload: person,
  });
}
```

Egy mező későbbi módosítása `patch`-csel:

```ts
bus.publish({
  ...baseEnvelope('remote-people'),
  messageName: 'person',
  messageVersion: 1,
  kind: 'state',
  stateKey: 'person',
  operation: 'patch',
  revision: ++personRevision,
  payload: { email: 'uj.email@pelda.hu' },
});
```

> **Figyelem – a `patch` mélységi (deep) merge-patch.** A `payload`-ban szereplő
> `null` érték **törli** az adott kulcsot, nem `null`-ra állítja. A beágyazott
> objektumok kulcsonként, rekurzívan fésülődnek össze (nem teljes csere). Ha
> literál `null`-t szeretnél tárolni, használj `replace` operációt. (Lásd
> `mergePatch` a `src/core/state-sync.ts`-ben.)

Fogadó oldal — a revízió alapján eldobja az elavult (out-of-order) frissítéseket:

```ts
let lastRevision = -1;

bus.subscribe(
  'person',
  (message) => {
    const parsed = StateMessageSchema.safeParse(message);
    if (!parsed.success) {
      return;
    }
    if (parsed.data.revision <= lastRevision) {
      return;
    }
    lastRevision = parsed.data.revision;
    applyPersonState(parsed.data.operation, parsed.data.payload);
  },
  { subscriberId: 'remote-orders' },
);
```

**Tipikus használat:** megosztott entitás pillanatképe több remote között,
host által kezelt, munkamenet-szintű adat revízió-ellenőrzéssel.

---

## 8. `user-context` — „a bejelentkezett felhasználó megjelenítési kontextusa”

**Mire jó:** dedikált kind a bejelentkezett felhasználó **nem érzékeny**
megjelenítési és útválasztási kontextusához. A payload **strukturált**
(`UserContext`), nem szabad blob. Tokenek és jogosultsági mátrixok **nem** ide
valók – azok a szerveren maradnak. Ez a kind a remote-ok közti koordinációhoz és
a UI összehangolásához van.

A `UserContext` payload mezői:

| Mező | Kötelező? | Szerep |
| --- | --- | --- |
| `userId` | igen | A felhasználó azonosítója. |
| `displayName` | igen | Megjelenített név. |
| `avatarUrl` | nem | Avatár URL. |
| `rolesForUi` | igen | UI-szintű szerepek tömbje (csak megjelenítéshez!). |
| `tenantId` | nem | Bérlő azonosítója több-bérlős rendszerben. |
| `locale` | nem | Nyelvi/területi beállítás. |
| `featureFlags` | nem | UI feature flagek (`Record<string, boolean>`). |
| `sessionVersion` | nem | Munkamenet-verzió string. |

### Valós helyzet: bejelentkezés vagy bérlőváltás után minden remote igazodjon

A host bejelentkezés után közzéteszi a felhasználói kontextust. Minden remote
feliratkozik rá, és ennek megfelelően jeleníti meg a nevet, a nyelvet és a
UI-szerepeket.

Küldő oldal (host):

```ts
bus.publish({
  ...baseEnvelope('shell-host'),
  messageName: 'auth:user-context',
  messageVersion: 1,
  kind: 'user-context',
  sensitivity: 'internal',
  payload: {
    userId: 'u-123',
    displayName: 'Kovács Anna',
    rolesForUi: ['orders.viewer', 'profile.editor'],
    tenantId: 'tenant-eu',
    locale: 'hu-HU',
    featureFlags: { newDashboard: true },
    sessionVersion: '2026-06-01T00:00:00Z',
  },
});
```

Fogadó oldal (bármely remote):

```ts
import { UserContextMessageSchema } from '@lkovari/microfrontend-platform-communication';

bus.subscribe(
  'auth:user-context',
  (message) => {
    const parsed = UserContextMessageSchema.safeParse(message);
    if (!parsed.success) {
      return;
    }
    const ctx = parsed.data.payload;
    setLocale(ctx.locale);
    setHeaderName(ctx.displayName);
    toggleEditButtons(ctx.rolesForUi.includes('orders.editor'));
  },
  { subscriberId: 'remote-orders' },
);
```

**Tipikus használat:** közzététel bejelentkezés után, bérlő- vagy nyelvváltáskor,
illetve UI-t érintő szerepváltozásnál.

---

## 9. Angular integráció (rövid példa)

Angular oldalon a `BusService` becsomagolja ugyanezeket a műveleteket, így a
kind-specifikus viselkedés (pl. `sendCommand`) ugyanúgy elérhető:

```ts
import { Component, inject } from '@angular/core';
import { BusService } from '@lkovari/microfrontend-platform-communication/angular';

@Component({
  selector: 'app-export-button',
  standalone: true,
  template: `<button (click)="export()">Export</button>`,
})
export class ExportButtonComponent {
  private readonly bus = inject(BusService);

  protected async export(): Promise<void> {
    const result = await this.bus.sendCommand({
      messageName: 'orders:export',
      messageVersion: 1,
      messageId: crypto.randomUUID(),
      correlationId: crypto.randomUUID(),
      source: 'remote-orders',
      occurredAtUtc: new Date().toISOString(),
      sensitivity: 'internal',
      kind: 'command',
      commandName: 'orders.export.csv',
      payload: { format: 'csv' },
    });

    if (!result.accepted) {
      console.error(result.message);
    }
  }
}
```

---

## 10. Gyakorlati jó tanácsok és buktatók

- **Mindig validálj fogadáskor.** A feliratkozó handler `MessageBase`-t kap;
  futtasd le a megfelelő séma `safeParse`-ját, mielőtt a `payload`-hoz nyúlsz.
- **A `kind` nem dísz.** A busz tényleges logikája függ tőle: a `query`
  `timeoutMs`/`expectedResult` mezőitől, a `command` `ackTimeoutMs`-étől, a
  `state` revíziójától.
- **Válaszoknál a `causationId` kötelező logikailag.** A `request()` elutasítja a
  választ, ha annak `causationId`-ja nem egyezik a kérés `messageId`-jával.
- **Az `accepted: true` nem egyenlő a kézbesítéssel.** A `bridge.tryPublish()`
  (és az `attemptPublish()`) `accepted: true` eredménye azt jelenti, hogy az
  üzenet átment a validáción és **elfogadásra került kézbesítésre** — nem
  garantálja, hogy az előfizetők már meg is kapták. A `microtask` dispatch
  miatt a tényleges kézbesítés egy későbbi microtaskban történik.
- **A `patch` mélységi merge-patch.** A `null` érték törli a kulcsot; literál
  `null`-hoz használj `replace`-t (lásd a `state` szakaszt).
- **`sensitivity: 'restricted'` alapból tiltott** a buszon (`defaultSensitivityPolicy`).
  Érzékeny adatot (tokent) ne tegyél üzenetbe; a `user-context` is csak nem érzékeny
  megjelenítési adatra való.
- **Revíziókezelés a `state`-nél.** Tartsd monoton növekvőnek a `revision`-t
  `stateKey`-enként, és a fogadó oldalon dobd el a régebbi revíziókat.
- **Verziózz tudatosan.** A `messageVersion`-t és a `TopicRegistry`-t használd a
  szerződések evolúciójához; a `versionedMessageSchema(schema, version)` literálra
  rögzíti a verziót.
- **Új kind hozzáadása nem triviális.** A `MessageKind` zárt halmaz; bővítéséhez
  egyszerre kell frissíteni a `MessageKindSchema`-t, a megfelelő Zod sémát, a host
  híd policy-ját és a dokumentációt.

---

## 11. Összefoglaló tábla

| Kind | Buszművelet | Vár választ? | Kulcsmezők | Tipikus eset |
| --- | --- | --- | --- | --- |
| `event` | `bus.publish` | nem | `eventKind`, `payload` | szűrő változott, navigáció kész |
| `command` | `bus.sendCommand` | igen (ACK) | `commandName`, `ackTimeoutMs` | export indítása, host művelet |
| `query` | `bus.request` | igen (válasz) | `queryName`, `expectedResult`, `timeoutMs` | adat lekérése mutáció nélkül |
| `state` | `bus.publish` (+ state sync) | nem | `stateKey`, `operation`, `revision` | megosztott entitás szinkron |
| `user-context` | `bus.publish` | nem | strukturált `UserContext` payload | login, bérlő-/nyelvváltás |
