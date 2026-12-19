# @lkovari/microfrontend-platform-communication — Javítások összefoglaló (1-19)

Ez a dokumentum a 19 auditált probléma **ténylegesen bevezetett javítását** írja le magyarul:
- mi volt a hiba,
- mi lett a javítás,
- mit oldott meg.

---

## 1) C-01 — `onConflict` opció elveszett az adapterekben

**Hiba**  
Angular, React és Vue adapter oldalon az `onConflict` opció nem került továbbadásra a `createHostBridge` hívásnak.

**Javítás**  
Mindhárom adapterben bekerült az `onConflict` továbbadása a bridge létrehozásakor.

**Mit oldott meg**  
Az adapterek most konzisztensen kezelik a bridge ütközési politikát (`throw`, `return-existing`, `replace`), nincs csendes alapértelmezésre visszaesés.

---

## 2) C-02 — `request()` párosítási hiba (szigorú ok-okozati illesztés)

**Hiba**  
A kérés-válasz párosítás nem volt kellően szigorú, és bizonyos esetekben félreérthető volt a kulcsillesztés.

**Javítás**  
Szigorú szabály lett bevezetve: a válasz csak akkor tekinthető érvényesnek, ha `response.causationId === request.messageId`.

**Mit oldott meg**  
Determinisztikus, stabil request-response korreláció; megszűntek a bizonytalan vagy implicit fallback viselkedések.

---

## 3) H-01 — React `HostBridgeProvider` felesleges újralétrehozások

**Hiba**  
Inline `remotes` tömb esetén a provider újrarenderkor új bridge-et hozhatott létre.

**Javítás**  
Stabil dependency kezelés került bevezetésre (értékazonosság alapú figyelés).

**Mit oldott meg**  
Nincs indokolatlan bridge dispose/create ciklus, stabilabb runtime működés és kevesebb mellékhatás.

---

## 4) H-02 — React `useSubscribe` újrafeliratkozási zaj

**Hiba**  
Inline handler miatt gyakori leiratkozás/feliratkozás történhetett.

**Javítás**  
Ref-alapú, stabil wrapper került be, amely mindig a legfrissebb handlert hívja.

**Mit oldott meg**  
Csökkent a subscription churn, kisebb eséllyel marad ki üzenet renderciklusok között.

---

## 5) H-03 — Angular DI hibaüzenetek nem voltak irányítottak

**Hiba**  
`provideBus()` / `provideHostBridge()` hiányában általános, nehezen értelmezhető injector hibák jelentkeztek.

**Javítás**  
Opcionális inject + jól olvasható, célzott runtime hibaüzenetek kerültek be.

**Mit oldott meg**  
Gyorsabb hibakeresés, egyértelmű integrációs útmutatás a fogyasztó alkalmazásoknak.

---

## 6) H-04 — Schema/contract drift kockázat

**Hiba**  
A TypeScript contract és a Zod schema eltérhetett egymástól.

**Javítás**  
A contract típusok schema-ból származtatott (derive-olt) irányba lettek rendezve.

**Mit oldott meg**  
Lényegesen kisebb drift-kockázat, konzisztensebb fordítási és futásidejű típkép.

---

## 7) M-01 — Metadata fallback operátor finomítása

**Hiba**  
A fallback logika korábban truthy/falsey alapú volt.

**Javítás**  
Nullish szemantikára (`??`) állt át az azonosítók és időbélyeg fallback generálása.

**Mit oldott meg**  
Kiszámíthatóbb mezőkitöltés, elkerülhetőek a felesleges felülírások.

---

## 8) M-02 — `QueryMessage` phantom generic tisztítás

**Hiba**  
Volt olyan típusparaméter, amely futásidőben nem volt kikényszeríthető.

**Javítás**  
A query contract egyszerűsítve lett, a félrevezető phantom rész kivezetésre került.

**Mit oldott meg**  
Átláthatóbb API, kevesebb hamis típusbiztonsági érzet.

---

## 9) M-03 — `avatarUrl` URL validáció hiánya

**Hiba**  
`avatarUrl` mezőbe nem URL érték is átmehetett.

**Javítás**  
URL formátum-validáció került a user-context schema-ba.

**Mit oldott meg**  
Erősebb inputminőség és korábbi hibaészlelés a payloadokban.

---

## 10) M-04 — Ack szemantika (`ok` -> `accepted`)

**Hiba**  
Az `ok` mező félrevezető lehetett a tényleges kézbesítési garanciához képest.

**Javítás**  
Az ack/nack contract és implementáció `accepted` diszkriminátorra váltott.

**Mit oldott meg**  
Pontosabb jelentés: az üzenet elfogadottsága látszik, nem hamis kézbesítési ígéret.

---

## 11) M-05 — `patch` viselkedés egységesítése

**Hiba**  
A patch viselkedése korábban nem volt elég egyértelmű/konzisztens összetett állapotokra.

**Javítás**  
Merge-patch szemantika került bevezetésre (objektum merge, `null` törlés, nem-objektum csere).

**Mit oldott meg**  
Kiszámítható állapotfrissítés bonyolultabb nested struktúrák esetén is.

---

## 12) M-06 — Sync dispatcher re-entrancia

**Hiba**  
Újraküldési láncoknál re-entrancia problémák léphettek fel.

**Javítás**  
Re-entrancy guard került a flush folyamatba.

**Mit oldott meg**  
Stabilabb sync dispatch viselkedés, kisebb stack-overflow kockázat hosszú láncoknál.

---

## 13) M-07 — Vue `useSubscribe` lifecycle-időzítés

**Hiba**  
Feliratkozás túl korán történhetett a komponens életciklusában.

**Javítás**  
Feliratkozás `onMounted`, leiratkozás `onUnmounted` fázisba került.

**Mit oldott meg**  
Kisebb szivárgási kockázat, tisztább lifecycle alapú erőforrás-kezelés.

---

## 14) M-08 — `HostBridgeService.getBus()` explicit típus

**Hiba**  
Hiányzott az explicit visszatérési típus.

**Javítás**  
`getBus(): Bus` explicit típusmegadás került be.

**Mit oldott meg**  
Jobb API-olvashatóság és stabilabb típuskontraktus.

---

## 15) L-01 — Angular provider helper return type explicitálás

**Hiba**  
`provideBus()` / `provideHostBridge()` return type nem volt explicit.

**Javítás**  
`EnvironmentProviders` explicit visszatérési típus került hozzáadásra.

**Mit oldott meg**  
Egységesebb Angular API, jobb IDE és type-check támogatás.

---

## 16) L-02 — TTL ágak dedikált tesztjeinek hiánya

**Hiba**  
A TTL logika kritikus ágai nem voltak külön tesztelve.

**Javítás**  
Külön TTL tesztek kerültek be (lejárt, hibás dátum, jövőbeli timestamp).

**Mit oldott meg**  
Megbízhatóbb időalapú validáció regresszióvédelme.

---

## 17) L-03 — Root barrel konzisztencia

**Hiba**  
A root export viselkedése nem volt teljesen konzisztens framework szempontból.

**Javítás**  
A root barrel tisztítva lett, framework-specifikus importok subpath irányba rendezve.

**Mit oldott meg**  
Átláthatóbb importstratégia és kisebb félreértési lehetőség.

---

## 18) L-04 — `validationDescriptor` strukturális validáció

**Hiba**  
A descriptor mező validációja túl laza volt.

**Javítás**  
Strukturált schema-validáció került be a `validationDescriptor` mezőre.

**Mit oldott meg**  
Korábbi és pontosabb hibadetektálás invalid meta-adatok esetén.

---

## 19) L-05 + L-06 — Válaszvalidáció és Angular mátrix CI

**Hiba**  
`request()` választípusa futásidőben nem volt opcionálisan validálva, és Angular verziókompatibilitás sem volt mátrixban ellenőrizve.

**Javítás**  
`request()` opcionális `responseValidator` támogatást kapott, és bekerült Angular verziómátrix CI workflow.

**Mit oldott meg**  
Erősebb futásidejű típusbiztonság a válaszokra, illetve jobb többverziós kompatibilitási garancia CI oldalon.

---

# Utólagos finomítások (follow-up, 20-23)

Az alábbi tételek nem nyitott audit-hibák, hanem a fenti javítások melletti
**lezáró finomítások**: lokális tesztkörnyezet igazítása és dokumentációs
pontosítások, hogy a kód és a dokumentáció ne csússzon szét.

---

## 20) L-06 (lokális kiegészítés) — Angular devDependency emelése v19-re

**Hiba**  
A CI mátrix futtatta a 17/18/19 verziókat, de a `package.json` devDependency
továbbra is `@angular/core: ^17.3.0`-ra volt rögzítve, így a lokális `pnpm test`
csak Angular 17-et gyakorolt.

**Javítás**  
A `@angular/core` és `@angular/compiler` devDependency `^19.0.0`-ra emelve
(`mfe-platform-communication/package.json`). A több verzió közti lefedettséget
továbbra is az `angular-matrix.yml` CI mátrix adja (17/18/19).

**Mit oldott meg**  
A lokális fejlesztés a legújabb támogatott Angular API-felülettel fut, a
többverziós kompatibilitást pedig a CI fedi — megszűnt a „lokálisan csak 17”
vakfolt.

---

## 21) M-05 (dokumentáció) — `patch` merge-patch és `null`-törlés szemantika dokumentálása

**Hiba**  
A `patch` viselkedése kódban már mély (recursive) merge-patch lett, ahol a `null`
érték törli a kulcsot, de a dokumentáció (`README.md`, `messagekind-usage-hu.md`)
még a régi „sekély/JSON-patch jellegű delta” leírást tartalmazta.

**Javítás**  
Mindkét dokumentum `patch` leírása frissült: rekurzív merge-patch, `null` =
kulcstörlés (RFC 7396 jellegű), és literál `null`-hoz `replace` javasolt.
A `messagekind-usage-hu.md` `state` szakaszába figyelmeztető callout is került.

**Mit oldott meg**  
A dokumentáció a tényleges futásidejű viselkedést tükrözi; a régi sekély-merge
viselkedésre vagy literál `null`-ra építő fogyasztók nem ütköznek meglepetésbe.

---

## 22) C-02 (dokumentáció) — A `causationId === messageId` korrelációs szabály kiemelése

**Hiba**  
A kérés-válasz párosítás futásidőben kikényszerített, de a dokumentáció nem
emelte ki eléggé, hogy a válaszoló félnek kötelező `response.causationId`-t a
kérés `messageId`-jára állítania.

**Javítás**  
Kiemelt callout került a `messagekind-usage-hu.md` `command` szakaszába, és a
`README.md` request/response pontja is megemlíti a futásidejű ellenőrzést.

**Mit oldott meg**  
Egyértelmű integrációs elvárás a válaszadóknak; kevesebb „néma timeout” a hibás
vagy hiányzó `causationId` miatt.

---

## 23) M-04 (dokumentáció) — `accepted: true` jelentésének pontosítása

**Hiba**  
Az `accepted: true` (a `tryPublish` / `attemptPublish` eredménye) könnyen
összetéveszthető a tényleges kézbesítéssel, holott `microtask` dispatch mellett
az üzenet ekkor még csak sorba állítva van.

**Javítás**  
A `messagekind-usage-hu.md` buktatók szakasza kiegészült: az `accepted: true`
„kézbesítésre elfogadott”, nem „kézbesített” jelentésű.

**Mit oldott meg**  
Pontosabb fogyasztói elvárások a publish eredményéről; nincs hamis kézbesítési
garancia feltételezés.

