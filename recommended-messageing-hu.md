# Ajánlott üzenetküldési technológia a platform kommunikációs könyvtárhoz

Ez a dokumentum összegyűjti a „jelenlegi platform kommunikációs könyvtárhoz legjobb” ajánlásokat,
a könyvtár tényleges architektúrája alapján: **host által vezérelt, egyetlen megosztott bus példány**
(`window.__MFE_BRIDGE__`), ahol a remote-ok Module Federation segítségével épülnek be a host-ba
(egy dokumentum / egy realm), **WHATWG DOM** (`EventTarget` + `CustomEvent`) alapokon, Zod validációval,
deduplikációval, policy-vel és egy request/response koordinátorral.

## Lényeg

- **A jelenlegi könyvtárhoz összességében a legjobb:** tartsd meg a **WHATWG DOM `EventTarget` / `CustomEvent`** megoldást alapértelmezett transzportként.
- **A legjobb egyetlen kiegészítés a hatókör bővítésére átépítés nélkül:** **BroadcastChannel** (azonos eredetű, több fül).
- **Kifejezetten cross-origin iframe-ekhez a legjobb:** **`MessageChannel` / `postMessage`**.
- Minden más helyzetfüggő, és **nem** helyettesítheti az alap bus-t.

## Miért nyer az `EventTarget` / `CustomEvent` a jelenlegi tervnél

A könyvtár a remote-okat **egy dokumentumban / egy realm-ben** futtatja (Module Federation a host oldalra). Erre:

- Szinkron, memórián belüli, szerializáció nélküli kézbesítés — nincs structured-clone költség, élő objektumreferenciák adhatók át.
- Nincs origin / handshake / port huzalozás.
- Illeszkedik a meglévő `deliver()` / `subscribe()` implementációhoz, és tisztán együttműködik a Zod validációval,
  a deduplikációval, a policy-vel és a request/response koordinátorral.

Minden más opció szerializációt, aszinkron ugrásokat vagy koordinációs bonyolultságot ad hozzá, ami az
egydokumentumos esetben felesleges. Maradjon ez az alapértelmezett.

## Az alternatívák rangsorolása ehhez a könyvtárhoz

### 1. szint — érdemes opcionális adapterként hozzáadni (valós topológiai hiányok)

- **BroadcastChannel** — a legjobb kiegészítés. **Azonos eredetű, külön fülek/ablakok** esetén:
  natív pub/sub, nincs központi koordinátor, nincs port handshake. Szinte 1:1 leképezhető a publish/subscribe API-ra.
  Ezt érdemes elsőként hozzáadni.
- **`MessageChannel` / `postMessage`** — az egyetlen helyes választás **cross-origin iframe-ekhez**.
  Szükséges a host↔remote handshake-hez (minden remote kap egy `MessagePort`-ot). Csak akkor add hozzá,
  ha a cross-origin beágyazás valós követelmény.

### 2. szint — csak ha konkrét nem-funkcionális igény merül fel

- **SharedWorker** — csak akkor hasznos, ha *egyetlen mérvadó broker* kell több fülön át, vagy ha a bus
  munkáját a fő szálról le akarod terhelni. Életciklus- és debug-bonyolultságot ad; túlzás, hacsak a több fülön
  átívelő koordináció nem központi funkció.
- **Service Worker + Clients API** — csak akkor indokolt, ha az üzeneteknek **túl kell élniük a navigációkat**,
  vagy hálózattal/cache-sel kell koordinálniuk. Gyenge általános célú bus (az életciklus ellenséges az alacsony késleltetésű üzenetküldéssel).

### 3. szint — kerülendő üzenetküldési transzportként

- **`localStorage` `storage` esemény** — esetlen, csak szöveg, folyamatos property-mutációt igényel.
  Csak tartalék jelzésként elfogadható, elsődleges bus-ként nem.
- **IndexedDB** — **állapottároló, nem üzenettranszport**. Háttértárolóként szolgálhat a `StateSyncCoordinator`
  számára tartós pillanatképekhez, de nem üzenetküldési csatorna. Eseményekhez ne használd.
- **Egyszerű megosztott memóriareferenciák** — a megosztott bus már gyakorlatilag lefedi; nem kell tovább formalizálni.

## Ajánlott stratégia: egy modell, cserélhető transzportok

A bus egy típusos API mögé van absztrahálva, így az ideális végállapot változatlanul hagyja az üzenetküldési
modellt, és csak a transzportot teszi cserélhetővé.

```text
Contracts + Zod + Policy + Dedupe + Request/Response   <- változatlan „üzenetküldési modell”
                     |
            Transzport adapter (cserélhető)
        +------------+-------------+--------------+
   EventTarget    BroadcastChannel  MessageChannel  (WebSocket/SSE -> backend)
  (alapértelmezett, (azonos eredetű,  (cross-origin
   egy dokumentum)   több fül)         iframe-ek)
```

Konkrét lépések:

1. **Tartsd meg az `EventTarget` / `CustomEvent` megoldást alapértelmezett transzportként** a `bus.ts`-ben.
2. Emeld ki a transzportot egy kis interfész mögé (pl. `postRaw(message)` + `onRaw(handler)`), hogy a
   `deliver()` / `subscribe()` ne kösse be fixen a DOM target-et.
3. Először adj hozzá egy **BroadcastChannel adaptert** (legnagyobb érték, legkisebb bonyolultság), majd egy
   `MessageChannel` adaptert csak akkor, ha a cross-origin iframe-ek követelménnyé válnak.
4. Az **IndexedDB**-t kizárólag a state sync opcionális tartós háttértárolójaként kezeld, soha ne eseménycsatornaként.

## Topológiai puska

| Topológia | Ajánlott transzport |
| --- | --- |
| Remote-ok egy host oldalon (Module Federation, egy dokumentum) | **WHATWG DOM `EventTarget` / `CustomEvent`** (jelenlegi alapértelmezés) |
| Azonos eredetű, több fül/ablak | **BroadcastChannel** (vagy SharedWorker brokerként) |
| Cross-origin iframe-ek | **`MessageChannel` / `postMessage`** |
| Szerver által vezérelt, remote-ok közötti események | **WebSocket / SSE** adapter a Host Bridge-be |
| Tartós megosztott állapot | **IndexedDB** a `StateSyncCoordinator` háttértárolójaként (nem eseményekhez) |
