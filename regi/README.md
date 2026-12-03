# Fresh-Air

Reszponzív drón-repüléstervező Leaflet + OpenStreetMap térképpel.

## Funkciók

- Repülési pont kijelölése a Fresh-Air saját térképén
- Repülési zóna megjelenítése
- OpenDroneSpace nyilvános statikus GeoJSON légtér-rétegek automatikus betöltése oldalmegnyitáskor
- OpenAIP kiegészítő légtéradat-lekérő adapter
- Légtérgeometriák megjelenítése ugyanazon a Leaflet-térképen
- Open-Meteo időjárásadatok
- Repülés előtti ellenőrzőlista

## OpenDroneSpace adatkapcsolat

A Fresh-Air az OpenDroneSpace nyilvános `static-data` klienskódjában hivatkozott GeoJSON fájlokat a saját szerverén keresztül tölti le, majd ugyanazon a Leaflet-térképen jeleníti meg, iframe nélkül. A lekérés minden oldalmegnyitáskor elindul; a szerver legfeljebb 5 percig gyorsítótárazza a forrásfájlokat.

Bekötött statikus rétegek: `airspaces.geojson`, `aerodrome-zones.geojson`, `rmz-tmz.geojson`, `protected-zones.geojson`, `no-drone-zones.geojson` és `osm-zones.geojson`. Az opcionális hiányzó rétegek kihagyhatók; az alap légterek és a no-drone zónák szükségesek.

**Fontos korlátozás:** a feltöltött OpenDroneSpace `static-data` fájl kizárólag statikus GeoJSON rétegeket hivatkozik. Nem tartalmaz napi AUP/NOTAM vagy dinamikus korlátozásokat kiszolgáló végpontot. Ezért a Fresh-Air ezeket nem jelzi úgy, mintha betöltötte volna őket. A napi dinamikus adatokhoz az adatgazda által engedélyezett, nyilvános adatkapcsolat szükséges.

Az adatok tájékoztató jellegűek. Repülés előtt ellenőrizd a hivatalos MyDroneSpace rendszert és a hatályos légügyi kiadványokat.

## Indítás

```bash
npm install
cp .env.example .env
# add meg az OPENAIP_API_KEY értékét, ha használod az OpenAIP adaptert
npm start
```

A szerver alapértelmezett címe: `http://localhost:3000`.
