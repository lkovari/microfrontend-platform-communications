# Frontend kommunikáció — WHATWG DOM Standard vs W3C Messaging API

Ez a dokumentum elmagyarázza, hogy a `@lkovari/microfrontend-platform-communication` könyvtár miért a **WHATWG DOM Standard** (`https://dom.spec.whatwg.org/`) specifikációra épül, és miért nem a **W3C Messaging API** (`https://www.w3.org/TR/messaging/`) specifikációra. Bemutatja mindkét szabvány gyakorlati felhasználási eseteit, korlátait, és az architektúra mögötti döntés indoklását.

---

## 1. A két specifikáció áttekintése

### 1.1 WHATWG DOM Standard — `EventTarget` + `CustomEvent`

| | |
|--|--|
| Specifikáció | [dom.spec.whatwg.org](https://dom.spec.whatwg.org/) |
| Karbantartó | WHATWG (Apple, Google, Mozilla, Microsoft) |
| Státusz | Living Standard (folyamatosan frissülő, élő szabvány) |
| Utolsó frissítés | 2026. május 21. |

**Mit biztosít:**

A WHATWG DOM Standard egy platform-semleges modellt definiál eseményekhez, tevékenységek megszakításához és csomópont-fákhoz. A microfrontend kommunikáció szempontjából a releváns részei:

- **`EventTarget`** — Általános esemény-kiküldő interfész. Bármely kód ugyanabban a JavaScript realmben (futtatókörnyezetben) létrehozhat egy önálló `EventTarget` példányt, regisztrálhat listenereket `addEventListener`-rel, és eseményeket küldhet `dispatchEvent`-tel.
- **`CustomEvent`** — Az `Event` osztály kiterjesztése egy tipizált `detail` tulajdonsággal, amely tetszőleges adatok átadására szolgál.
- **`Event`** — Az alap eseményosztály, amelyet a kézbesítés során típusellenőrzésre használunk.
- **`queueMicrotask()`** — Aszinkron microtask ütemezés (a HTML specifikációból, WHATWG-kompatibilis).
- **`crypto.randomUUID()`** — Egyedi üzenetazonosító generálás.

**Kulcstulajdonságok:**

- Ugyanazon JavaScript realm-en belüli kommunikáció (azonos oldal, azonos `window`, azonos szál)
- Nincs szerializáció — objektumreferenciákat ad át közvetlenül (zero-copy)
- Szinkron vagy microtask kézbesítés
- `CustomEvent<T>.detail` megőrzi a tipizált objektumokat
- Minimális komplexitás — böngésző-natív, nincs extra beállítás

### 1.2 W3C Messaging API — SMS/MMS rendszerszintű üzenetküldés

| | |
|--|--|
| Specifikáció | [w3.org/TR/messaging](https://www.w3.org/TR/messaging/) |
| Karbantartó | W3C System Applications Working Group |
| Státusz | **W3C Working Group Note** (2015. június 2.) — **nem Recommendation, a munkacsoport megszüntette a fejlesztést** |

**Mit biztosít:**

A W3C Messaging API egy **rendszerszintű API**, amely mobil üzenetküldő szolgáltatásokhoz (SMS és MMS) nyújt hozzáférést. Tipikus felhasználási esete egy mobil üzenetküldő kliens alkalmazás, amely lehetővé teszi SMS és MMS üzenetek küldését, fogadását és kezelését.

**Fő interfészek:**

- **`MessagingManager`** — Belépési pont az SMS és MMS szolgáltatásokhoz (`findMessages`, `findConversations`, `getMessage`, `deleteMessage`, `markMessageRead`)
- **`SmsManager`** — SMS-szolgáltatás kezelő (`send`, `segmentInfo`, `clear`, események: `onreceived`, `onsent`, `ondeliverysuccess`, `ondeliveryerror`)
- **`MmsManager`** — MMS-szolgáltatás kezelő (`send`, `fetch`, `getFetchMode`, `setFetchMode`)
- **`SmsMessage`** / **`MmsMessage`** — Üzenetreprezentációk (feladó, címzett, időbélyeg, kézbesítési állapot, üzenetosztály)
- **`Conversation`** — Üzenetcsoportosítás résztvevők vagy tárgy alapján
- **`MessagingCursor`** — Iteráció üzenetek vagy beszélgetések listáján

**Kulcstulajdonságok:**

- Telefonszámokra küld SMS/MMS üzeneteket (pl. `navigator.messaging.sms.send('+1234567890', 'Hello')`)
- Kézbesítési jelentések, olvasási visszajelzések
- SIM-kártya alapú szolgáltatásazonosítók (`serviceID`)
- MMS mellékletek (Blob, SMIL prezentáció)
- Rendszerszintű eseménykezelés (új üzenet érkezése, kézbesítési sikeresség/hiba)

---

## 2. Fontos felismerés: a W3C Messaging API NEM webes üzenetküldő szabvány

A `https://www.w3.org/TR/messaging/` specifikáció **teljesen más célra készült**, mint amit egy microfrontend kommunikációs könyvtár igényel. Ez egy kritikus megkülönböztetés:

| Szempont | W3C Messaging API (`/TR/messaging/`) | W3C Web Messaging (`/TR/webmessaging/`) | WHATWG DOM Standard |
|----------|---------------------------------------|------------------------------------------|---------------------|
| Cél | Mobil SMS/MMS küldés és fogadás | Böngésző-kontextusok közötti kommunikáció (`postMessage`, `MessageChannel`, `BroadcastChannel`) | In-process eseménykezelés ugyanazon JavaScript realm-en belül |
| Hatókör | Telefonhálózat (GSM, 3GPP) | Böngésző-ablakok, iframe-ek, workerek között | Azonos oldal, azonos szál |
| API felület | `navigator.messaging.sms.send()` | `window.postMessage()`, `new MessageChannel()` | `new EventTarget()`, `new CustomEvent()` |
| Szabvány állapota | **Megszünt** (Working Group Note, 2015) | W3C Recommendation (aktív) | Living Standard (aktív) |
| Böngésző-támogatás | **Nincs böngésző implementáció** — kizárólag kísérleti volt (Firefox OS) | Minden modern böngésző | Minden modern böngésző |

A W3C Messaging API (`/TR/messaging/`) és a W3C Web Messaging (`/TR/webmessaging/`) **két teljesen különböző specifikáció**, amelyek különböző problémákat oldanak meg.

---

## 3. Miért NEM használjuk a W3C Messaging API-t (`/TR/messaging/`)

### 3.1 Teljesen más probléma-domain

A W3C Messaging API **mobil telekommunikációs** üzenetküldésre készült — SMS és MMS küldés telefonszámokra, SIM-kártya alapú szolgáltatáskezelés, kézbesítési jelentések a mobilhálózaton keresztül. Ez a specifikáció:

- **Telefonhálózatot használ**, nem böngésző-belső kommunikációt
- **Fizikai eszközökhöz kötött** (SIM-kártya, mobilszolgáltató)
- **Nem webalkalmazások közötti kommunikációra tervezett**

Egy microfrontend kommunikációs könyvtárnak szüksége van arra, hogy JavaScript modulok között adjon át tipizált üzeneteket egyetlen oldalon belül — ez nem SMS/MMS küldés.

### 3.2 A specifikáció megszünt

A W3C System Applications Working Group 2015-ben **megszüntette a Messaging API fejlesztését**. A specifikáció státusza „Working Group Note" — ami azt jelenti, hogy a munkacsoport tudatosan döntött arról, hogy **nem viszi tovább Recommendation szintre**:

> *"Members of this Working Group have agreed not to progress the Messaging API specification further as a Recommendation track document, electing instead to publish it as an informative Working Group Note."*

### 3.3 Nincs böngésző implementáció

A W3C Messaging API-t **egyetlen mainstream böngésző sem implementálta**. Az egyetlen ismert kísérleti implementáció a Mozilla B2G (Boot to Gecko / Firefox OS) projektben volt, amely maga is megszűnt. Ma egyetlen böngészőben sem érhető el `navigator.messaging`.

### 3.4 Biztonsági korlátok

A specifikáció maga is kimondja: *"This API must be only exposed to trusted content"*. Ez egy rendszerszintű API, amely a felhasználó nevében küld SMS/MMS üzeneteket a mobilhálózatra — ennek nincsen helye egy webes microfrontend architektúrában.

---

## 4. Miért használjuk a WHATWG DOM Standard-ot

### 4.1 A projekt architektúrájához illeszkedik

Ez a könyvtár **Module Federation** microfrontendekhez készült, ahol minden remote (Angular, React, Vue) **ugyanabba az oldalba töltődik be** futásidőben. Minden résztvevő osztozik:

- Egyazon `window` objektumon
- Egyazon JavaScript realm-en
- Egyazon szálú végrehajtáson

Az `EventTarget` pontosan erre a forgatókönyvre optimális: egy önálló, a DOM fától független esemény-busz, amely natív böngésző API-ra épül.

### 4.2 Konkrét felhasználás a projektben

| API | Hol használjuk |
|-----|----------------|
| `new EventTarget()` | `src/core/bus.ts` — a bus egyetlen példányának gerince |
| `new CustomEvent<MessageBase>(type, { detail })` | `src/core/bus.ts` — üzenetboríték a kézbesítéshez |
| `target.addEventListener(type, listener)` | `src/core/bus.ts` — `subscribe()` és `observeAll()` |
| `target.removeEventListener(type, listener)` | `src/core/bus.ts` — leiratkozás és `dispose()` |
| `BusProvider` / `createBusPlugin` unmount cleanup | `src/react/BusProvider.tsx`, `src/vue/createBusPlugin.ts` — `bus.dispose()` provider/app lebontáskor (0.3.2; Angular `provideBus` `DestroyRef`-hez igazodik) |
| `target.dispatchEvent(event)` | `src/core/bus.ts` — üzenetkézbesítés |
| `event instanceof CustomEvent` | `src/core/bus-event.ts` — esemény típusellenőrzés |
| `queueMicrotask(fn)` | `src/core/dispatcher.ts` — microtask kézbesítési mód |
| `crypto.randomUUID()` | `src/core/host-bridge.ts` — üzenetazonosító generálás |

### 4.3 Előnyök a konkrét felhasználási esetben

- **Zero-copy kézbesítés** — Nincs szerializáció, az objektumreferenciák közvetlenül átadódnak. Nincs structured clone overhead minden üzenetnél.
- **Típusbiztonság megőrzése** — A `CustomEvent<MessageBase>.detail` megőrzi a TypeScript típusokat a határ átlépésekor. A structured clone elvesztené a típusinformációt.
- **Szinkron és microtask kézbesítés** — Választható `dispatch: 'sync'` (handler fut, mielőtt a `publish` visszatér) vagy `dispatch: 'microtask'` (aszinkron, de ugyanabban a microtask-ciklusban).
- **Minimális komplexitás** — Nincs szükség origin-ellenőrzésre, port-kezelésre, csatorna-életciklusra. Natív böngésző API, nincs polyfill, nincs extra függőség.
- **Nem-klónozható értékek átadása** — Függvények, osztálypéldányok, `EventTarget` referenciák is átadhatók (a structured clone ezt nem tudja).

---

## 5. Mikor praktikus a WHATWG DOM Standard (`EventTarget` + `CustomEvent`)

### 5.1 Ideális esetek

| Eset | Miért megfelelő |
|------|-----------------|
| **Module Federation** — minden remote ugyanabba az oldalba töltődik be | Egyetlen JavaScript realm, közös `window`, nincs szerializációs overhead |
| **single-spa** vagy hasonló micro-frontend loader | Ugyanaz az in-process modell, ahol a bundle-ök a host oldal kontextusában futnak |
| **Monorepo vagy polyrepo** — egy oldalon futó modulok közötti kommunikáció | Az `EventTarget` a repository-elrendezéstől függetlenül működik, csak az számít, hogy minden kód egy oldalon fut |
| **Magas teljesítményigény** — sok üzenet, alacsony latencia | Zero-copy, nincs szerializáció, nincs event loop késleltetés szinkron módban |
| **Tipizált üzenetátadás** — TypeScript típusok megőrzése | A `CustomEvent<T>.detail` referencia-átadással tartja meg a típusokat |
| **Framework-agnosztikus pub/sub** — Angular, React, Vue egy buszra kötve | Az `EventTarget` natív böngésző API, nem kötődik egyetlen keretrendszerhez sem |

### 5.2 NEM praktikus esetek

| Eset | Miért NEM megfelelő |
|------|---------------------|
| **iframe-ek** — remotok külön browsing contextben futnak | Az `EventTarget` nem léphet át browsing context határokat; külön `window` = külön `EventTarget`, az események nem látják egymást |
| **Web Worker / Service Worker kommunikáció** | A workerek külön szálú környezetek, saját globális scope-pal; az `EventTarget` nem éri el őket |
| **Cross-origin kommunikáció** — különböző domainek között | Az `EventTarget` az adott realm-en belül működik; cross-origin esetén `postMessage` kell |
| **Több böngészőlap (tab) közötti kommunikáció** | Minden tab külön JavaScript realm; a `BroadcastChannel` API kellene ehhez |
| **Szerver-oldali push** — backend → frontend valós idejű üzenetek | Az `EventTarget` kizárólag kliens-oldali; WebSocket, SSE vagy hasonló kell |

---

## 6. Mikor praktikus a W3C Messaging API (`/TR/messaging/`)

### 6.1 Elméletileg ideális esetek (ha a specifikáció élne)

| Eset | Miért lenne releváns |
|------|----------------------|
| **Natív mobil üzenetküldő alkalmazás** böngészőből | A specifikáció pontosan erre készült: SMS/MMS küldés és fogadás a `navigator.messaging` API-n keresztül |
| **Telekommunikációs PWA** — webes SMS kliens | Üzenetek keresése, beszélgetés-kezelés, kézbesítési jelentések |
| **IoT eszközök SMS-vezérlése** böngészőből | SIM-alapú szolgáltatáson keresztül rövid parancsok küldése |
| **Mobil üzenetküldő kliens** teljes inbox-kezeléssel | `findMessages`, `findConversations`, `markMessageRead`, `deleteMessage` |

### 6.2 A valóságban NEM praktikus — semmilyen esetben

| Ok | Részletek |
|----|-----------|
| **Megszűnt specifikáció** | A W3C munkacsoport 2015-ben leállította a fejlesztést; Working Group Note, nem Recommendation |
| **Nincs böngésző-támogatás** | Egyetlen mainstream böngésző sem implementálta; az egyetlen kísérleti implementáció (Firefox OS / B2G) a projekt megszűnésével eltűnt |
| **Nincs alternatív implementáció** | Sem polyfill, sem natív támogatás nem érhető el 2026-ban |
| **Biztonsági aggályok** | Rendszerszintű API, amely a felhasználó nevében küld SMS-t; a modern böngészők biztonsági modellje nem támogatja |
| **Irreleváns domain** | Mobil telekommunikáció vs webes alkalmazáson belüli üzenetkezelés — teljesen más felhasználási terület |

**Összefoglalva: a W3C Messaging API (`/TR/messaging/`) 2026-ban semmilyen gyakorlati felhasználásra nem alkalmas. A specifikáció halott, implementáció nélkül maradt, és a probléma-domainje (mobil SMS/MMS) teljesen más, mint a webes microfrontend kommunikáció.**

---

## 7. A W3C Web Messaging (`/TR/webmessaging/`) — a valódi alternatíva

Ha valódi webes üzenetküldő alternatívát keresünk a WHATWG DOM Standard mellé, az a **W3C Web Messaging** specifikáció (`https://www.w3.org/TR/webmessaging/`), nem a Messaging API:

| | |
|--|--|
| Specifikáció | [w3.org/TR/webmessaging](https://www.w3.org/TR/webmessaging/) |
| Karbantartó | W3C |
| Státusz | W3C Recommendation (aktív, minden böngészőben implementált) |

**Mit biztosít:**

- **`window.postMessage`** — Strukturáltan klónozható üzenetet küld egy másik browsing contextnek (iframe, popup, opener)
- **`MessageChannel`** — Két összekapcsolt `MessagePort` objektumot hoz létre dedikált kétoldalú kommunikációhoz
- **`BroadcastChannel`** — Azonos-origin, több-tab publish/subscribe

### 7.1 Mikor praktikus a W3C Web Messaging

| Eset | Miért megfelelő |
|------|-----------------|
| **iframe-alapú remotok** | A `postMessage` kifejezetten erre készült: cross-context üzenetküldés különböző browsing contexteken keresztül |
| **Cross-origin kommunikáció** | A `postMessage` origin-ellenőrzéssel biztosítja a biztonságos cross-origin üzenetváltást |
| **Több böngészőlap közötti szinkronizáció** | A `BroadcastChannel` same-origin, multi-tab pub/sub-ot biztosít |
| **Web Worker kommunikáció** | A `MessagePort` API-n keresztül host → worker és worker → worker üzenetváltás lehetséges |
| **Sandbox-olt remotok** | Ha a remotokat biztonsági okokból iframe-ben futtatjuk (separate origin), a `postMessage` az egyetlen lehetőség |

### 7.2 Mikor NEM praktikus a W3C Web Messaging

| Eset | Miért NEM megfelelő |
|------|---------------------|
| **Azonos oldalon futó Module Federation remotok** | Felesleges structured clone szerializáció minden üzenetnél, TypeScript típusbiztonság elvesztése, extra komplexitás |
| **Nem-klónozható értékek** | Függvények, osztálypéldányok, `EventTarget` referenciák nem adhatók át structured clone-nal |
| **Szinkron kézbesítés igénye** | Minden `postMessage` variáns aszinkron; szinkron kézbesítés nem lehetséges |
| **Teljesítmény-kritikus, nagy mennyiségű üzenet** | A structured clone minden üzenetnél deep copy-t végez, ami overhead-et jelent |

---

## 8. Miért NEM használja ez a projekt a W3C Web Messaging-et sem

Ez a könyvtár Module Federation microfrontendekhez készült, ahol minden remote **ugyanabba az oldalba** töltődik be — egyetlen `window`, egyetlen JavaScript realm. Ebben a modellben:

1. **Felesleges szerializáció** — A `postMessage` vagy `MessageChannel` minden üzenetnél structured clone-t végezne, ami deep copy-t jelent. Az `EventTarget` + `CustomEvent` referencia-átadással működik, zero-copy.
2. **TypeScript típusbiztonság elvesztése** — A structured clone elveszíti a típusinformációt a határ átlépésekor. A `CustomEvent<MessageBase>.detail` megőrzi.
3. **Extra komplexitás haszon nélkül** — Origin-ellenőrzés, port-kezelés, csatorna-életciklus mind szükségtelen overhead, ha minden kód egy oldalon fut.
4. **Nincs architekturális előny** — Mivel az összes résztvevő megosztja a `Bus` példányt a `window.__MFE_BRIDGE__` globálison keresztül, a cross-context képesség nem hoz értéket.

**Nincs egyetlen forrásfájl sem a projektben, amely referálna `postMessage`-re, `MessageChannel`-re, `MessagePort`-ra, `BroadcastChannel`-re vagy `MessageEvent`-re.**

---

## 9. Összehasonlító táblázat

| Szempont | WHATWG DOM (`EventTarget` + `CustomEvent`) | W3C Messaging API (`/TR/messaging/`) | W3C Web Messaging (`/TR/webmessaging/`) |
|----------|---------------------------------------------|---------------------------------------|------------------------------------------|
| **Cél** | In-process eseménykezelés | Mobil SMS/MMS küldés | Cross-context böngésző üzenetváltás |
| **Hatókör** | Azonos JavaScript realm (azonos oldal, szál) | Telefonhálózat (GSM/3GPP) | Cross-origin, cross-window, cross-worker |
| **Szerializáció** | Nincs — referencia-átadás (zero-copy) | N/A (hálózati protokoll) | Structured clone (deep copy, nincs függvény) |
| **Teljesítmény** | Maximális — nincs overhead | N/A | Structured clone overhead üzenetenként |
| **Típusbiztonság** | `CustomEvent<T>.detail` megőrzi | N/A | Elveszíti a típusinformációt |
| **Komplexitás** | Minimális — natív API | Magas — SIM, szolgáltató, hálózat | Közepes — origin-ellenőrzés, port-kezelés |
| **iframe-támogatás** | Nem — nem lép át browsing context határt | N/A | Igen — erre tervezték |
| **Böngésző-támogatás** | Minden modern böngésző | **Nincs** — egyetlen böngészőben sem elérhető | Minden modern böngésző |
| **Specifikáció státusza** | Living Standard (aktív, 2026) | Megszűnt (Working Group Note, 2015) | W3C Recommendation (aktív) |
| **Használja ez a projekt** | **Igen** — teljes bus runtime | **Nem** — irreleváns domain | **Nem** — felesleges overhead same-realm esetben |

---

## 10. Döntési fa: mikor melyiket válasszuk

```text
Microfrontend kommunikáció szükséges?
│
├─ Minden remote ugyanazon oldalon fut? (Module Federation, single-spa)
│   │
│   ├─ IGEN ──► WHATWG DOM Standard (EventTarget + CustomEvent)
│   │           ✓ Zero-copy, szinkron/microtask, típusbiztos
│   │           ✓ Ez a projekt erre épül
│   │
│   └─ NEM ──► Remotok iframe-ben futnak?
│       │
│       ├─ IGEN ──► W3C Web Messaging (postMessage / MessageChannel)
│       │           ✓ Cross-context, cross-origin támogatás
│       │           ✗ Structured clone overhead, típusvesztés
│       │
│       └─ NEM ──► Tabok közötti szinkronizáció kell?
│           │
│           ├─ IGEN ──► BroadcastChannel (W3C Web Messaging része)
│           │
│           └─ NEM ──► Worker kommunikáció?
│               │
│               ├─ IGEN ──► MessagePort (W3C Web Messaging része)
│               │
│               └─ NEM ──► Értékeld újra az architektúrát
│
└─ SMS/MMS küldés mobilhálózatra?
    │
    └─ Ez a W3C Messaging API (/TR/messaging/) lenne, DE:
        ✗ A specifikáció megszűnt (2015)
        ✗ Nincs böngésző-implementáció
        ✗ Nem használható 2026-ban
        → Használj natív mobil API-kat (Android/iOS) vagy harmadik feles szolgáltatásokat
```

---

## 11. Könyvtár életciklus és tesztlefedettség (0.3.2)

A WHATWG DOM modellhez illeszkedő életciklus-kezelés: amikor egy busz már nem kell, a `dispose()` meghívása eltávolítja az `EventTarget` listenereket (`removeEventListener`) és elutasítja a függőben lévő kéréseket. Korábban csak az Angular adapter (`provideBus` → `DestroyRef.onDestroy`) hívta automatikusan; a React `BusProvider` és a Vue `createBusPlugin` nem — ez memóriaszivárgást okozhatott HMR, lazy route és ismételt mount esetén. **0.3.2-től** mindhárom adapter automatikusan meghívja a `bus.dispose()`-t lebontáskor.

A **0.3.2** tesztlefedettsége a korábban le nem fedett, magas kockázatú viselkedési ágakra fókuszál (nem prioritás-címkékre):

| Terület | Mit fed le |
|---------|------------|
| **State `patch` és `null`** | RFC 7396-szerű kulcstörlés `null`-lal; beágyazott kulcs törlése; literális `null` csak `replace`-tel tárolható |
| **Sensitivity policy** | Alapértelmezett `restricted` tiltás; `enableDefaultSensitivityPolicy: false` feloldás; egyéni policy + alapértelmezett együttműködés |
| **Validator guard** | Regisztrálatlan `messageName` elutasítása; `allowUnregisteredMessageNames` engedélyezés |
| **Dedupe ablak lejárat** | `createDedupeGate` időablak; busz újraelfogadja ugyanazt a `messageId`-t az ablak után |
| **Request életciklus** | `dispose()` elutasítja a folyamatban lévő `request()`-et; párhuzamos kérések függetlenül oldódnak fel `causationId` alapján |
| **`sendCommand` hibák** | Validációs és dedupe Nack (nem csak timeout) |
| **Host-bridge `return-existing`** | Eltérő `appId`, bus-példány vagy `stateSync` opció esetén dob hibát |

Részletes tesztlista: a repository **`README.md`** „Test list with purpose” szekciója (**125** teszt, 7 fájl). Változások: **`mfe-platform-communication/CHANGELOG.md`** `[0.3.2]`.

---

## 12. Következtetés

A `@lkovari/microfrontend-platform-communication` könyvtár a **WHATWG DOM Standard** (`EventTarget` + `CustomEvent`) specifikációra épül, mert:

1. **A Module Federation architektúra megköveteli:** Minden remote egyazon oldalon, egyazon JavaScript realm-ben fut. Az `EventTarget` pontosan erre az in-process kommunikációs modellre optimális.

2. **A W3C Messaging API (`/TR/messaging/`) teljesen irreleváns:** Az SMS/MMS specifikáció más probléma-domainre készült (mobil telekommunikáció), megszűnt (2015), és egyetlen böngészőben sem érhető el. Webes microfrontend kommunikációhoz semmilyen formában nem alkalmazható.

3. **A W3C Web Messaging (`/TR/webmessaging/`) felesleges ebben az architektúrában:** Bár az a specifikáció webes üzenetváltásra készült, a `postMessage`/`MessageChannel`/`BroadcastChannel` API-k cross-context kommunikációra valók (iframe, popup, tab, worker). Azonos oldalon futó Module Federation remotok esetén ezek felesleges structured clone overhead-et, típusvesztést és extra komplexitást jelentenének.

4. **Az `EventTarget` a legjobb választás:** Zero-copy referencia-átadás, TypeScript típusbiztonság megőrzése, szinkron vagy microtask kézbesítés, minimális komplexitás — mindez natív böngésző API-val, külső függőség nélkül.
