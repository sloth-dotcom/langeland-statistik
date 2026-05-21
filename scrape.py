#!/usr/bin/env python3
"""Fetch all active Langeland cases from Boligsiden API and emit data.json.

Usage: python3 scrape.py [output_path]

Output schema matches what app.js expects: array of objects with
keys adresse, postnr, by, type, kategori, pris, m2, m2pris, liggetid,
maegler_kaede, maegler_kontor, lat, lon, url, etc.
"""
import json, subprocess, sys, time, datetime
from collections import Counter

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0 Safari/537.36"
BASE = "https://api.boligsiden.dk"
ZIPS = ['5900', '5932', '5935', '5943', '5953']

TYPE_MAP = {
    'villa': 'Villa', 'condo': 'Ejerlejlighed', 'terraced house': 'Rækkehus',
    'holiday house': 'Fritidshus', 'allotment': 'Fritidsgrund',
    'hobby farm': 'Landejendom', 'farm': 'Landejendom',
    'all-year plot': 'Helårsgrund', 'all year plot': 'Helårsgrund',
    'holiday plot': 'Fritidsgrund', 'plot': 'Helårsgrund',
    'cooperative': 'Andelsbolig', 'project sale': 'Projektsalg',
    'commercial property': 'Erhvervsejendom', 'housing cooperative': 'Andelsbolig',
}
ERHVERV_TYPES = {'Erhvervsejendom', 'Landejendom', 'Andelsbolig', 'Projektsalg', 'Boligudlejningsejendom'}

CHAIN_PATTERNS = [
    ('Nybolig',   ['nybolig']),
    ('EDC',       ['edc']),
    ('Home',      ['home ', ' home']),
    ('Estate',    ['estate ']),
    ('Danbolig',  ['danbolig']),
    ('RealMæglerne', ['realmæglerne', 'real mæglerne']),
    ('LokalBolig', ['lokalbolig', 'lokal bolig']),
    ('BRIKK',     ['brikk']),
    ('Pernille Sams', ['pernille sams']),
    ('LangelandsMægleren', ['langelandsmægleren']),
    ('Min Bolighandel', ['min bolighandel']),
    ('LILIENHOFF', ['lilienhoff']),
    ('Storm & Dubourg', ['storm & dubourg']),
    ('Meng Bolig & Erhverv', ['meng bolig']),
    ('Sydfynske Boliger', ['sydfynske boliger']),
    ('Estaldo',    ['estaldo']),
    ('Beboli',     ['beboli']),
    ('Multibolig', ['multibolig']),
    ('Niels Thorsen', ['niels thorsen']),
    ('Bernd Mittelsdorf', ['mittelsdorf']),
]

def curl(url):
    r = subprocess.run(['curl', '-sSL', '-A', UA,
                        '-H', 'Referer: https://www.boligsiden.dk/',
                        '-H', 'Accept: application/json',
                        '--compressed', '-m', '30', url],
                       capture_output=True, timeout=40)
    return r.stdout.decode('utf-8', errors='replace') if r.returncode == 0 else None

def chain_from_name(name):
    n = (name or '').lower()
    for chain, needles in CHAIN_PATTERNS:
        if any(s in n for s in needles): return chain
    return 'Andre'

def fetch_all_cases():
    zip_q = '&'.join(f'zipCodes={z}' for z in ZIPS)
    page, per, out = 1, 100, []
    while True:
        text = curl(f'{BASE}/search/cases?per_page={per}&page={page}&{zip_q}')
        if not text: break
        d = json.loads(text)
        cases = d.get('cases') or []
        if not cases: break
        out.extend(cases)
        total = d.get('totalHits') or 0
        print(f'  page {page}: +{len(cases)} (total {len(out)} of {total})', file=sys.stderr)
        if len(out) >= total: break
        page += 1
        time.sleep(0.3)
    return out

def get_realtor(rid, cache):
    if rid in cache: return cache[rid]
    text = curl(f'{BASE}/realtors/{rid}')
    try: cache[rid] = json.loads(text) if text else {}
    except: cache[rid] = {}
    time.sleep(0.15)
    return cache[rid]

def days_int(v):
    if isinstance(v, dict): v = v.get('days') or v.get('total') or 0
    try: return int(v) if v else 0
    except: return 0

def to_row(c, realtor_cache, today):
    a = c.get('address') or {}
    coord = c.get('coordinates') or {}
    realtor = c.get('realtor') or {}
    rid = ((realtor.get('_links') or {}).get('self') or {}).get('href', '').replace('/realtors/', '')
    r = get_realtor(rid, realtor_cache) if rid else {}
    name = r.get('name', '') or ''
    ci = r.get('contactInformation') or {}

    addr_type = (a.get('addressType') or '').lower()
    bolig_type = TYPE_MAP.get(addr_type, addr_type.capitalize() if addr_type else 'Ukendt')
    kategori = 'Erhverv' if bolig_type in ERHVERV_TYPES else 'Privat'

    buildings = a.get('buildings') or []
    main = buildings[0] if buildings else {}
    pris = c.get('priceCash') or 0
    m2 = c.get('housingArea') or main.get('housingArea') or main.get('totalArea') or 0
    land_m2 = c.get('lotArea') or 0
    m2pris = c.get('perAreaPrice') or (int(pris / m2) if (pris and m2) else 0)
    days = days_int(c.get('daysOnMarket')) or days_int(c.get('daysListed')) or days_int(c.get('timeOnMarket'))

    case_url = c.get('caseUrl') or ''
    if case_url.startswith('/'): case_url = 'https://www.boligsiden.dk' + case_url

    return {
        'case_id': c.get('caseID'),
        'url': case_url,
        'adresse': f"{(a.get('roadName') or '').strip()} {(a.get('houseNumber') or '').strip()}".strip(),
        'postnr': str(a.get('zipCode') or ''),
        'by': a.get('cityName') or '',
        'type': bolig_type,
        'kategori': kategori,
        'pris': int(pris) if pris else 0,
        'm2': int(m2) if m2 else 0,
        'land_m2': int(land_m2) if land_m2 else None,
        'm2pris': int(m2pris) if m2pris else 0,
        'rum': main.get('numberOfRooms') or c.get('numberOfRooms'),
        'byggeaar': main.get('yearBuilt'),
        'lat': coord.get('lat') if isinstance(coord, dict) else None,
        'lon': coord.get('lon') if isinstance(coord, dict) else None,
        'maegler_kaede': chain_from_name(name),
        'maegler_kontor': name,
        'maegler_person': '',
        'maegler_titel': '',
        'maegler_url': f'https://www.boligsiden.dk/ejendomsmaegler/butik/{rid}' if rid else '',
        'maegler_tlf': ci.get('phone', '') or '',
        'kontor_by': ci.get('cityName', '') or '',
        'liggetid': days,
        'salgsdato': (today - datetime.timedelta(days=days)).isoformat(),
        'salgstype': 'Aktiv (til salg)',
        'energimaerke': c.get('energyLabel') or '',
    }

def main(out_path='data.json'):
    print('Fetching cases…', file=sys.stderr)
    cases = fetch_all_cases()
    print(f'Got {len(cases)} cases. Resolving realtors…', file=sys.stderr)
    cache, rows = {}, []
    today = datetime.date.today()
    for c in cases:
        r = to_row(c, cache, today)
        if r['pris']:
            r['id'] = len(rows) + 1
            rows.append(r)
    with open(out_path, 'w') as f:
        json.dump(rows, f, ensure_ascii=False, separators=(',', ':'))
    print(f'\nWrote {len(rows)} rows to {out_path}', file=sys.stderr)
    print('Per kæde:', Counter(r['maegler_kaede'] for r in rows), file=sys.stderr)
    print('Per kategori:', Counter(r['kategori'] for r in rows), file=sys.stderr)

if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'data.json')
