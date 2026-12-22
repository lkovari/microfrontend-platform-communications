# Frontend kommunikáció — WHATWG DOM Standard vs W3C Messaging API

Ez a dokumentum elmagyarázza, hogy a `@lkovari/microfrontend-platform-communication` könyvtár **0.4.0** változata melyik böngészős szabványra épül, és miért. A **WHATWG DOM Standard** (`https://dom.spec.whatwg.org/`) továbbra is az alapértelmezett, azonos oldalon futó busz. A **W3C Web Messaging** (`https://www.w3.org/TR/webmessaging/`) `window.postMessage` API-ja a 0.4.0-tól a CrossOrigin iframe-útvonalon használt. A **W3C Messaging API** (`https://www.w3.org/TR/messaging/`) továbbra sem része a könyvtárnak.

A dokumentum bemutatja mindhárom specifikáció gyakorlati felhasználási eseteit, korlátait, és a 0.4.0 architektúra mögötti döntés indoklását.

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

Egy microfrontend kommunikációs könyvtárnak szüksége van arra, hogy JavaScript modulok között adjon át tipizált üzeneteket. Ez nem SMS/MMS küldés.

### 3.2 A specifikáció megszünt

A W3C System Applications Working Group 2015-ben **megszüntette a Messaging API fejlesztését**. A specifikáció státusza „Working Group Note" — ami azt jelenti, hogy a munkacsoport tudatosan döntött arról, hogy **nem viszi tovább Recommendation szintre**:

> *"Members of this Working Group have agreed not to progress the Messaging API specification further as a Recommendation track document, electing instead to publish it as an informative Working Group Note."*

### 3.3 Nincs böngésző implementáció

A W3C Messaging API-t **egyetlen mainstream böngésző sem implementálta**. Az egyetlen ismert kísérleti implementáció a Mozilla B2G (Boot to Gecko / Firefox OS) projektben volt, amely maga is megszűnt. Ma egyetlen böngészőben sem érhető el `navigator.messaging`.

### 3.4 Biztonsági korlátok

A specifikáció maga is kimondja: *"This API must be only exposed to trusted content"*. Ez egy rendszerszintű API, amely a felhasználó nevében küld SMS/MMS üzeneteket a mobilhálózatra — ennek nincsen helye egy webes microfrontend architektúrában.

---

## 4. Miért marad a WHATWG DOM Standard az alapértelmezett út

### 4.1 A Module Federation architektúrához illeszkedik

A 0.4.0-ban a **default** út változatlan: ha a hívó nem állít be `TransportMode`-ot, a könyvtár a korábbi in-process SameOrigin utat futtatja. A Module Federation remote-ok (Angular, React, Vue) **ugyanabba az oldalba töltődnek be** futásidőben. Minden résztvevő osztozik:

- Egyazon `window` objektumon
- Egyazon JavaScript realm-en
- Egyazon szálú végrehajtáson

Az `EventTarget` pontosan erre a forgatókönyvre optimális: egy önálló, a DOM fától független esemény-busz, amely natív böngésző API-ra épül. A `provideBus`, `provideHostBridge` és `provideRemotePlatformBus` szignatúrája nem kap kötelező transport opciót.

### 4.2 Konkrét felhasználás a projektben

| API | Hol használjuk |
|-----|----------------|
| `new EventTarget()` | `src/core/bus.ts` — a helyi bus gerince |
| `new CustomEvent<MessageBase>(type, { detail })` | `src/core/bus.ts` — üzenetboríték a kézbesítéshez |
| `target.addEventListener(type, listener)` | `src/core/bus.ts` — `subscribe()` és `observeAll()` |
| `target.removeEventListener(type, listener)` | `src/core/bus.ts` — leiratkozás és `dispose()` |
| `BusProvider` / `createBusPlugin` unmount cleanup | `src/react/BusProvider.tsx`, `src/vue/createBusPlugin.ts` — `bus.dispose()` provider/app lebontáskor |
| `target.dispatchEvent(event)` | `src/core/bus.ts` — üzenetkézbesítés |
| `event instanceof CustomEvent` | `src/core/bus-event.ts` — esemény típusellenőrzés |
| `queueMicrotask(fn)` | `src/core/dispatcher.ts` — microtask kézbesítési mód |
| `crypto.randomUUID()` | `src/core/host-bridge.ts` — üzenetazonosító generálás |
| `parent.__MFE_BRIDGE__.tryPublish` | `src/transport/same-origin-transport.ts` — azonos originű iframe küldése, `postMessage` nélkül |
| `window.postMessage` / `message` listener | `src/transport/cross-origin-transport.ts` — CrossOrigin iframe küldés és fogadás |

### 4.3 Előnyök az azonos oldalon futó esetben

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
| **Module Federation** — minden remote ugyanabba az oldalba töltődik be | Egyetlen JavaScript realm, közös `window`, nincs szerializációs overhead. Ez a 0.4.0 default útja. |
| **single-spa** vagy hasonló micro-frontend loader | Ugyanaz az in-process modell, ahol a bundle-ök a host oldal kontextusában futnak |
| **Monorepo vagy polyrepo** — egy oldalon futó modulok közötti kommunikáció | Az `EventTarget` a repository-elrendezéstől függetlenül működik, csak az számít, hogy minden kód egy oldalon fut |
| **Magas teljesítményigény** — sok üzenet, alacsony latencia | Zero-copy, nincs szerializáció, nincs event loop késleltetés szinkron módban |
| **Tipizált üzenetátadás** — TypeScript típusok megőrzése | A `CustomEvent<T>.detail` referencia-átadással tartja meg a típusokat |
| **Framework-agnosztikus pub/sub** — Angular, React, Vue egy buszra kötve | Az `EventTarget` natív böngésző API, nem kötődik egyetlen keretrendszerhez sem |
| **Azonos originű iframe, ha a parent bridge olvasható** | A 0.4.0 explicit `SameOrigin` transportja a parent `__MFE_BRIDGE__.tryPublish` hívását és a parent bus `observeAll` feliratkozását használja. Nincs `postMessage` és nincs structured clone. |

### 5.2 NEM praktikus esetek

| Eset | Miért NEM megfelelő önmagában |
|------|-------------------------------|
| **Cross-origin iframe** | Az `EventTarget` nem léphet át browsing context határokat, és a parent `window` cross-origin esetben nem olvasható. A 0.4.0 erre a `CrossOrigin` transportot adja: `window.postMessage`. |
| **Web Worker / Service Worker kommunikáció** | A workerek külön szálú környezetek, saját globális scope-pal; az `EventTarget` nem éri el őket. A 0.4.0 worker transportot nem ad. |
| **Több böngészőlap (tab) közötti kommunikáció** | Minden tab külön JavaScript realm. A 0.4.0 `BroadcastChannel` adaptert nem ad. |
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

## 7. A W3C Web Messaging (`/TR/webmessaging/`) — a valódi webes alternatíva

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
| **Cross-origin iframe-alapú remotok** | A `postMessage` kifejezetten erre készült: cross-context üzenetküldés különböző browsing contexteken keresztül. A 0.4.0 CrossOrigin transportja ezt használja. |
| **Cross-origin kommunikáció** | A `postMessage` origin-ellenőrzéssel biztosítja a biztonságos cross-origin üzenetváltást |
| **Több böngészőlap közötti szinkronizáció** | A `BroadcastChannel` same-origin, multi-tab pub/sub-ot biztosít. A 0.4.0 ezt nem implementálja. |
| **Web Worker kommunikáció** | A `MessagePort` API-n keresztül host → worker és worker → worker üzenetváltás lehetséges. A 0.4.0 ezt nem implementálja. |
| **Sandbox-olt remotok** | Ha a remotokat biztonsági okokból iframe-ben, külön originön futtatjuk, a `postMessage` a használható böngészős út |

### 7.2 Mikor NEM praktikus a W3C Web Messaging

| Eset | Miért NEM megfelelő |
|------|---------------------|
| **Azonos oldalon futó Module Federation remotok** | Felesleges structured clone szerializáció minden üzenetnél, TypeScript típusbiztonság elvesztése, extra komplexitás. Ezért marad a default út `EventTarget`. |
| **Azonos originű iframe, ahol a parent bridge olvasható** | A 0.4.0 SameOrigin transportja közvetlen hídon megy, clone nélkül. A `postMessage` itt felesleges másolatot készítene. |
| **Nem-klónozható értékek** | Függvények, osztálypéldányok, `EventTarget` referenciák nem adhatók át structured clone-nal |
| **Szinkron kézbesítés igénye** | Minden `postMessage` variáns aszinkron; szinkron kézbesítés nem lehetséges |
| **Teljesítmény-kritikus, nagy mennyiségű üzenet azonos realmben** | A structured clone minden üzenetnél deep copy-t végez, ami overhead-et jelent |

---

## 8. A 0.4.0 hogyan használja a W3C Web Messaging-et

A 0.3.2-ig a könyvtár egyáltalán nem használt `postMessage`-et. A 0.4.0 ezt megváltoztatja, de csak opt-in módon.

### 8.1 Három út, három technológia

| Út | Mikor | Technológia | Másolás |
|----|-------|-------------|---------|
| Default, nincs `TransportMode` | Host és remote ugyanazon az oldalon | WHATWG `EventTarget` + `CustomEvent` | Nincs — objektumreferencia |
| Explicit `SameOrigin` | Azonos originű iframe, a parent bridge olvasható | Parent `tryPublish` + parent bus `observeAll` | Nincs — objektumreferencia |
| Explicit `CrossOrigin` | Az iframe originje eltér a hostétól | W3C `window.postMessage` | Böngészős structured clone |

A módválasztás mindig explicit. A könyvtár nem próbálja ki a `window.parent.location` értékét, mert cross-origin esetben ez kivételt dob.

### 8.2 CrossOrigin küldés és fogadás

Küldés:

1. A küldő Zoddal ellenőrzi a `WireEnvelope` objektumot.
2. Meghívja: `peer.postMessage({ token, env }, peerOrigin)`.
3. A `peerOrigin` pontos origin. Üres string vagy `'*'` a konstruktorban hibát dob, listener nélkül.
4. A böngésző structured clone másolatot készít. A könyvtár nem futtat saját `JSON.stringify` / `JSON.parse` kört.
5. A kézbesítés aszinkron.

Fogadás, a `window` `message` listenerben:

1. `event.origin === peerOrigin`
2. `event.source === peer`
3. Zod: `{ token, env }` és a belső `WireEnvelope`
4. `tokensEqual` a tokenre
5. `protocolVersion === MFE_BRIDGE_PROTOCOL_VERSION` (jelenleg `1`)
6. Érvényes envelope esetén a helyi bus `attemptPublish` hívása. A fogadó oldalon újra lefut a Zod, policy, registry, TTL és dedupe.

Bármely sikertelen ellenőrzés eldobja az üzenetet. A listener életben marad. A token soha nem kerül logba.

### 8.3 Miért `postMessage`, és mikor lenne indokolt a `MessageChannel`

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

### 8.4 A busz API nem változik

A hívó továbbra is `publish`, `attemptPublish`, `sendCommand`, `request`, `subscribe` és `observeAll` metódusokat használ. A transport opcionális réteg. A `createTransportBus` a helyi buszt és a transportot köti össze. A `createSwitchableTransport` `switchTo(mode)` hívással vált `SameOrigin` és `CrossOrigin` között.

Ha a `TransportMode` nincs beállítva, a könyvtár nem hoz létre transport listenert, és a 0.3.2-es in-process út fut.

---

## 9. Összehasonlító táblázat

| Szempont | WHATWG DOM (`EventTarget` + `CustomEvent`) | W3C Messaging API (`/TR/messaging/`) | W3C Web Messaging (`/TR/webmessaging/`) |
|----------|---------------------------------------------|---------------------------------------|------------------------------------------|
| **Cél** | In-process eseménykezelés | Mobil SMS/MMS küldés | Cross-context böngésző üzenetváltás |
| **Hatókör** | Azonos JavaScript realm (azonos oldal, szál) | Telefonhálózat (GSM/3GPP) | Cross-origin, cross-window, cross-worker |
| **Szerializáció** | Nincs — referencia-átadás (zero-copy) | N/A (hálózati protokoll) | Structured clone (deep copy, nincs függvény) |
| **Teljesítmény** | Maximális — nincs overhead | N/A | Structured clone overhead üzenetenként |
| **Típusbiztonság** | `CustomEvent<T>.detail` megőrzi | N/A | Elveszíti a típusinformációt |
| **Komplexitás** | Minimális — natív API | Magas — SIM, szolgáltató, hálózat | Közepes — origin-ellenőrzés; `MessageChannel` esetén port-kezelés |
| **iframe-támogatás** | Nem — nem lép át browsing context határt | N/A | Igen — erre tervezték |
| **Böngésző-támogatás** | Minden modern böngésző | **Nincs** — egyetlen böngészőben sem elérhető | Minden modern böngésző |
| **Specifikáció státusza** | Living Standard (aktív, 2026) | Megszűnt (Working Group Note, 2015) | W3C Recommendation (aktív) |
| **Használja ez a projekt 0.4.0-ban** | **Igen** — default bus runtime és explicit SameOrigin iframe | **Nem** — irreleváns domain | **Igen, részben** — CrossOrigin transport `postMessage`-dzsel. `MessageChannel`, `MessagePort` és `BroadcastChannel` nincs használatban. |

---

## 10. Döntési fa: mikor melyiket válasszuk

```text
Microfrontend kommunikáció szükséges?
│
├─ Minden remote ugyanazon oldalon fut? (Module Federation, single-spa)
│   │
│   ├─ IGEN ──► WHATWG DOM Standard (EventTarget + CustomEvent)
│   │           ✓ Zero-copy, szinkron/microtask, típusbiztos
│   │           ✓ Ez a 0.4.0 default útja; TransportMode nélkül ez fut
│   │
│   └─ NEM ──► Remote iframe-ben fut?
│       │
│       ├─ IGEN, azonos origin, parent bridge olvasható
│       │       ──► 0.4.0 SameOrigin transport
│       │           ✓ parent.tryPublish + observeAll
│       │           ✓ objektumreferencia, nincs postMessage
│       │
│       ├─ IGEN, más origin
│       │       ──► 0.4.0 CrossOrigin transport
│       │           ✓ window.postMessage({ token, env }, peerOrigin)
│       │           ✓ structured clone, origin/source/Zod/token ellenőrzés
│       │           ✗ MessageChannel nincs implementálva
│       │
│       └─ NEM ──► Tabok közötti szinkronizáció kell?
│           │
│           ├─ IGEN ──► BroadcastChannel kellene
│           │           ✗ A 0.4.0 ezt nem adja
│           │
│           └─ NEM ──► Worker kommunikáció?
│               │
│               ├─ IGEN ──► MessagePort kellene
│               │           ✗ A 0.4.0 ezt nem adja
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

## 11. Könyvtár életciklus és tesztlefedettség (0.4.0)

A WHATWG DOM modellhez illeszkedő életciklus-kezelés megmarad: amikor egy busz már nem kell, a `dispose()` meghívása eltávolítja az `EventTarget` listenereket (`removeEventListener`) és elutasítja a függőben lévő kéréseket. A React `BusProvider` és a Vue `createBusPlugin` 0.3.2-től automatikusan meghívja a `bus.dispose()`-t lebontáskor; az Angular `provideBus` a `DestroyRef`-hez igazodik.

A 0.4.0 transport réteg saját `dispose()`-t kap:

- `createSameOriginTransport` leiratkozik a parent bus `observeAll` feliratkozásáról
- `createCrossOriginTransport` eltávolítja a `window` `message` listenert
- `createSwitchableTransport` dispose-olja az aktív transportot
- `createTransportBus().dispose()` leveszi a saját observereit, és visszaállítja az eredeti `switchTo` wrappelést. A beinjektált helyi buszt és transportot nem dispose-olja.

Váltáskor a `createTransportBus` a folyamatban lévő `request` / `sendCommand` hívásokat `BusValidationError` `delivery` kóddal és `transport switched; retry the request` üzenettel lezárja. Azonos módú `switchTo` no-op, a pending kérések megmaradnak.

A **0.4.0** tesztkészlete **188** teszt. A transport ágak külön fájlokban vannak:

| Terület | Mit fed le |
|---------|------------|
| **Wire schema** | `WireEnvelope` és CrossOrigin `{ token, env }` elfogadás/elutasítás; `tokensEqual` |
| **SameOrigin transport** | Parent bridge, token, hiányzó bridge, dispose |
| **CrossOrigin transport** | Pontos `peerOrigin`, `'*'` tiltás, origin/source/Zod/token/`protocolVersion`, structured clone következmények |
| **Switchable transport** | FIFO outbox, azonos módú no-op, factory hiba, dispose váltás közben, sorosított `switchTo` |
| **Transport bus** | Echo védelem, remote `messageId`, pending request megszakítás váltáskor, state resync |
| **CrossOrigin integráció** | Host–child oda-vissza kézbesítés |

A korábbi busz-, bridge-, registry-, state-sync-, validation- és adapter-tesztek megmaradnak. Részletes tesztlista: a repository **`README.md`** „Test list with purpose” szekciója. Változások: **`mfe-platform-communication/CHANGELOG.md`** `[0.4.0]`.

---

## 12. Következtetés

A `@lkovari/microfrontend-platform-communication` **0.4.0** könyvtár továbbra is a **WHATWG DOM Standard** (`EventTarget` + `CustomEvent`) specifikációra épül alapértelmezésként, mert:

1. **A Module Federation architektúra ezt követeli:** Minden remote egyazon oldalon, egyazon JavaScript realm-ben fut. Az `EventTarget` pontosan erre az in-process kommunikációs modellre optimális. Ha a hívó nem állít be `TransportMode`-ot, ez az út fut.

2. **A W3C Messaging API (`/TR/messaging/`) teljesen irreleváns:** Az SMS/MMS specifikáció más probléma-domainre készült (mobil telekommunikáció), megszűnt (2015), és egyetlen böngészőben sem érhető el. Webes microfrontend kommunikációhoz semmilyen formában nem alkalmazható.

3. **A W3C Web Messaging (`/TR/webmessaging/`) a 0.4.0-ban már nem teljesen unused:** Azonos oldalon a `postMessage` továbbra is felesleges structured clone overhead. Cross-origin iframe esetén viszont ez a helyes böngészős út. A könyvtár a CrossOrigin transportban `window.postMessage`-et használ, pontos `peerOrigin`-nel, fail-closed fogadási ellenőrzésekkel. A `MessageChannel` / `MessagePort` transport **future improvement**: a 0.4.0 nem implementálja. A `BroadcastChannel` és a worker transport szintén nincs kész.

4. **Az azonos originű iframe külön eset:** Ha a parent `__MFE_BRIDGE__` olvasható, a SameOrigin transport közvetlen hídon megy, `postMessage` és structured clone nélkül.

5. **Az `EventTarget` marad a legjobb default:** Zero-copy referencia-átadás, TypeScript típusbiztonság megőrzése, szinkron vagy microtask kézbesítés, minimális komplexitás — mindez natív böngésző API-val. A transport réteg ezt nem cseréli le, csak kiegészíti, ha a host és a remote külön browsing contextben fut.
