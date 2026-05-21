# Langeland boligstatistik

Statisk dashboard over aktive boligsager på Langeland (postnumre 5900, 5932, 5935, 5943, 5953) — fordelt på Privat & Erhverv på tværs af alle ejendomsmæglerkæder.

## Data

Hentet fra **Boligsiden's offentlige API** (`api.boligsiden.dk/search/cases` + `/realtors/{id}`) — dækker alle 17 mæglerkæder med Langeland-portefølje, herunder Nybolig, EDC, Home, Danbolig, Estate, RealMæglerne, LokalBolig, BRIKK m.fl.

For at opdatere data:

```sh
python3 scrape.py data.json
./build-data.sh
```

## Lokalt

```sh
python3 -m http.server 8000
# åbn http://localhost:8000
```

Eller bare åbn `index.html` direkte i en browser (alt loades via CDN + lokal `data.js`).

## Stack

- Vanilla JS + HTML/CSS
- [Chart.js](https://www.chartjs.org/) til diagrammer
- [Leaflet](https://leafletjs.com/) + OpenStreetMap til kort
- Ingen build-step
