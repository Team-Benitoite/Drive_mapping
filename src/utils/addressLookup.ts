import { prefectures } from './prefectures';

export interface AddressLookupResult {
  address: string;
  prefectureCode: string;
  name?: string;
}

export function matchPrefectureCodeFromAddress(addressText: string): string {
  const normalized = String(addressText || '').trim();
  if (!normalized) return '';

  for (const prefecture of prefectures) {
    if (normalized.includes(prefecture.name)) {
      return String(prefecture.code);
    }
  }
  return '';
}

function buildJapaneseAddressFromNominatim(data: GeocodingResult): string {
  const parts = data.address;
  if (parts) {
    const state = parts.province || parts.state || '';
    const city =
      parts.city ||
      parts.town ||
      parts.village ||
      parts.municipality ||
      parts.county ||
      '';
    const wardOrDistrict = parts.city_district || '';
    const neighborhood = parts.neighbourhood || parts.hamlet || '';
    // A nearby highway is often the nearest mapped object, not the postal address.
    const road = parts.house_number || !state ? parts.road : '';
    const houseNumber = parts.house_number || '';

    const segments: string[] = [];
    const county = parts.town || parts.village ? parts.county : '';
    for (const seg of [state, county, city, wardOrDistrict, parts.suburb, parts.quarter, neighborhood, road]) {
      if (seg && !segments.includes(seg)) {
        segments.push(seg);
      }
    }
    const joined = `${segments.join('')}${houseNumber ? houseNumber : ''}`.trim();
    if (joined) return joined;
  }

  const display = String(data.display_name || '').trim();
  if (!display) return '';

  // Nominatimのdisplay_nameは詳細から国名の順で並ぶため、日本表記を整える
  const cleaned = display
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && part !== '日本' && !/^\d{3}-?\d{4}$/.test(part))
    .reverse()
    .join('');
  return cleaned || display;
}

interface GeocodingResult {
  display_name?: string;
  name?: string;
  address?: Record<string, string | undefined>;
}

const geocodingCache = new Map<string, AddressLookupResult>();
let nextLookupAt = 0;

async function lookupPlace(url: URL): Promise<AddressLookupResult> {
  const cached = geocodingCache.get(url.href);
  if (cached) return cached;

  // Space requests for routes with multiple stops and reuse repeated locations.
  const startAt = Math.max(Date.now(), nextLookupAt);
  nextLookupAt = startAt + 1100;
  if (startAt > Date.now()) {
    await new Promise(resolve => window.setTimeout(resolve, startAt - Date.now()));
  }
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('住所を取得できませんでした。');
  const payload = await response.json() as GeocodingResult | GeocodingResult[];
  const data = Array.isArray(payload) ? payload[0] : payload;
  const address = data && buildJapaneseAddressFromNominatim(data);
  if (!address) throw new Error('この地点の住所を特定できませんでした。');

  const result = { address, name: data.name, prefectureCode: matchPrefectureCodeFromAddress(address) };
  geocodingCache.set(url.href, result);
  return result;
}

export function reverseGeocodeToJapaneseAddress(
  lat: number,
  lng: number,
  includePlaceName = false,
): Promise<AddressLookupResult> {
  const url = new URL('https://nominatim.openstreetmap.org/reverse');
  url.search = new URLSearchParams({
    format: 'jsonv2', lat: String(lat), lon: String(lng), 'accept-language': 'ja',
    zoom: includePlaceName ? '18' : '16',
  }).toString();
  return lookupPlace(url);
}

export function lookupAddressByPlaceName(name: string): Promise<AddressLookupResult> {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.search = new URLSearchParams({
    format: 'jsonv2', q: name, 'accept-language': 'ja', addressdetails: '1', countrycodes: 'jp', limit: '1',
  }).toString();
  return lookupPlace(url);
}

export async function lookupAddressByPostalCode(
  rawPostalCode: string,
): Promise<AddressLookupResult> {
  const digits = rawPostalCode.replace(/[^0-9]/g, '');
  if (digits.length !== 7) {
    throw new Error('郵便番号は7桁の数字で入力してください（例: 100-0001）。');
  }

  const url = `https://zipcloud.ibsnet.co.jp/api/search?zipcode=${digits}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error('郵便番号検索サービスへの接続に失敗しました。');
  }

  const data = (await response.json()) as {
    status: number;
    message: string | null;
    results:
      | {
          address1: string;
          address2: string;
          address3: string;
          prefcode: string;
        }[]
      | null;
  };

  if (data.status !== 200 || !data.results || data.results.length === 0) {
    throw new Error(
      data.message || '該当する郵便番号の住所が見つかりませんでした。',
    );
  }

  const first = data.results[0];
  const address = `${first.address1 || ''}${first.address2 || ''}${first.address3 || ''}`.trim();
  const prefectureCode =
    matchPrefectureCodeFromAddress(first.address1) ||
    (first.prefcode ? String(Number(first.prefcode)) : '');

  return {
    address,
    prefectureCode,
  };
}
