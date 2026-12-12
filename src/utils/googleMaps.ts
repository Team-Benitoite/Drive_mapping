import type { RouteLocationPoint, RouteLocationSource } from '../types/models';
import { matchPrefectureCodeFromAddress } from './addressLookup';
import { prefectures } from './prefectures';

const DIRECTIONS_URL = 'https://www.google.com/maps/dir/';
const EMBED_DIRECTIONS_URL =
  'https://www.google.com/maps/embed/v1/directions';

interface DirectionsParts {
  origin: string;
  destination: string;
  waypoints: string[];
}

export interface ParsedRoutePointInfo {
  label: string;
  address: string;
  prefectureCode: string;
  coords?: { lat: number; lng: number } | null;
}

export interface ParsedGoogleMapsRoute {
  isValidGoogleMapsUrl: boolean;
  isShortenedUrl: boolean;
  hasParsedRoute: boolean;
  start: string;
  goal: string;
  waypoints: string[];
  startPoint: ParsedRoutePointInfo | null;
  goalPoint: ParsedRoutePointInfo | null;
  waypointPoints: ParsedRoutePointInfo[];
  destinationAddressCandidate: string;
  destinationCoords: { lat: number; lng: number } | null;
  detectedPrefectureCode: string;
  detectedSubPrefectureCodes: string[];
}

export interface ExpandedGoogleMapsResponse {
  expandedUrl: string;
  ogTitle: string;
  ogDescription: string;
}

function pointLocation(point: RouteLocationPoint): string {
  const address = String(point?.address || '').trim();
  if (address) return address;
  return String(point?.label || '').trim();
}

export function getRouteLocations(
  route: RouteLocationSource | null | undefined,
): string[] {
  const locations = [...(route?.route_points || [])]
    .sort((left, right) => (left.sort_order || 0) - (right.sort_order || 0))
    .map(pointLocation)
    .filter(Boolean);

  const routeAddress = String(route?.address || '').trim();
  if (
    locations.length === 1 &&
    routeAddress &&
    locations[0] !== routeAddress
  ) {
    locations.push(routeAddress);
  }

  return locations;
}

function getDirectionsParts(
  route: RouteLocationSource | null | undefined,
): DirectionsParts | null {
  const locations = getRouteLocations(route);
  if (locations.length < 2) return null;

  return {
    origin: locations[0],
    destination: locations[locations.length - 1],
    waypoints: locations.slice(1, -1),
  };
}

export function buildGoogleMapsDirectionsUrl(
  route: RouteLocationSource | null | undefined,
): string {
  const directions = getDirectionsParts(route);
  if (!directions) return '';

  const params = new URLSearchParams({
    api: '1',
    origin: directions.origin,
    destination: directions.destination,
    travelmode: 'driving',
  });

  if (directions.waypoints.length) {
    params.set('waypoints', directions.waypoints.join('|'));
  }

  return `${DIRECTIONS_URL}?${params.toString()}`;
}

export function buildGoogleMapsEmbedUrl(
  route: RouteLocationSource | null | undefined,
  apiKey: string | null | undefined,
): string {
  const directions = getDirectionsParts(route);
  const key = String(apiKey || '').trim();
  if (!directions || !key) return '';

  const params = new URLSearchParams({
    key,
    origin: directions.origin,
    destination: directions.destination,
    mode: 'driving',
  });

  if (directions.waypoints.length) {
    params.set('waypoints', directions.waypoints.join('|'));
  }

  return `${EMBED_DIRECTIONS_URL}?${params.toString()}`;
}

function isKnownGoogleMapsHost(url: URL): boolean {
  const hostname = url.hostname.toLowerCase();
  if (hostname === 'maps.app.goo.gl' || hostname === 'app.goo.gl') {
    return true;
  }
  if (hostname === 'goo.gl' || hostname === 'g.co') {
    return url.pathname.startsWith('/maps');
  }
  const googleDomain =
    /(^|\.)google\.[a-z]{2,}(?:\.[a-z]{2,})?$/.test(hostname);
  if (!googleDomain) return false;

  return hostname.startsWith('maps.google.') || url.pathname.startsWith('/maps');
}

function isShortenedGoogleMapsUrlObj(url: URL): boolean {
  const hostname = url.hostname.toLowerCase();
  return (
    hostname === 'maps.app.goo.gl' ||
    hostname === 'app.goo.gl' ||
    ((hostname === 'goo.gl' || hostname === 'g.co') &&
      url.pathname.startsWith('/maps'))
  );
}

export function normalizeGoogleMapsUrlInput(
  value: string | null | undefined,
): string {
  const trimmed = String(value || '').trim();
  if (!trimmed) return '';

  let candidate = trimmed;
  if (!/^https?:\/\/\S+$/i.test(candidate)) {
    const embeddedMatch = candidate.match(/https?:\/\/[^\s<>"']+/i);
    if (embeddedMatch) {
      candidate = embeddedMatch[0].replace(/[。、」】）)]+$/, '');
    } else if (
      /^(?:maps\.app\.goo\.gl|app\.goo\.gl|goo\.gl\/maps|g\.co\/maps|(?:www\.|maps\.)?google\.[a-z]{2,}(?:\.[a-z]{2,})?\/maps|maps\.google\.[a-z]{2,}(?:\.[a-z]{2,})?)/i.test(
        candidate,
      )
    ) {
      candidate = `https://${candidate.replace(/^\/+/, '')}`;
    }
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' && isKnownGoogleMapsHost(parsed)) {
      parsed.protocol = 'https:';
      return parsed.toString();
    }
    return candidate;
  } catch {
    return candidate;
  }
}

export function isGoogleMapsUrl(value: string | null | undefined): boolean {
  const input = normalizeGoogleMapsUrlInput(value);
  if (!input) return true;

  try {
    const url = new URL(input);
    if (url.protocol !== 'https:') return false;
    return isKnownGoogleMapsHost(url);
  } catch {
    return false;
  }
}

export function getSafeGoogleMapsUrl(value: string | null | undefined): string {
  const input = normalizeGoogleMapsUrlInput(value);
  return input && isGoogleMapsUrl(input) ? input : '';
}

export function buildGoogleMapsSearchUrl(query: string | null | undefined): string {
  const trimmed = String(query || '').trim();
  if (!trimmed) return '';
  const params = new URLSearchParams({
    api: '1',
    query: trimmed,
  });
  return `https://www.google.com/maps/search/?${params.toString()}`;
}

export function getRouteGoogleMapsUrl(
  route: RouteLocationSource & {
    google_maps_url?: string | null;
    title?: string | null;
    prefecture_name?: string | null;
  },
): string {
  const shared = getSafeGoogleMapsUrl(route.google_maps_url);
  if (shared) return shared;
  const directions = buildGoogleMapsDirectionsUrl(route);
  if (directions) return directions;
  const fallbackQuery =
    String(route.address || '').trim() ||
    [route.prefecture_name, route.title].filter(Boolean).join(' ').trim();
  return buildGoogleMapsSearchUrl(fallbackQuery);
}

function decodeLocationSegment(raw: string): string {
  const normalized = raw.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(normalized).trim();
  } catch {
    return normalized.trim();
  }
}

export function parseCoordinateText(
  value: string | null | undefined,
): { lat: number; lng: number } | null {
  const trimmed = String(value || '').trim();
  const match = trimmed.match(/^(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (
    Number.isNaN(lat) ||
    Number.isNaN(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return { lat, lng };
}

function parseCoordinateWithLabel(
  value: string,
): { coords: { lat: number; lng: number }; label: string } | null {
  const trimmed = value.replace(/^(?:via|loc):/i, '').trim();
  const labeledMatch = trimmed.match(
    /^(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*\((.+)\)$/,
  );
  if (labeledMatch) {
    const coords = parseCoordinateText(`${labeledMatch[1]},${labeledMatch[2]}`);
    if (coords) {
      return { coords, label: labeledMatch[3].trim() };
    }
  }
  return null;
}

function extractCoordinatesFromPathAt(pathname: string): { lat: number; lng: number } | null {
  const atMatch = pathname.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (!atMatch) return null;
  return parseCoordinateText(`${atMatch[1]},${atMatch[2]}`);
}

function extractExactPinCoordinates(rawUrl: string): { lat: number; lng: number } | null {
  const matches = Array.from(
    rawUrl.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g),
  );
  if (!matches.length) return null;
  const lastMatch = matches[matches.length - 1];
  return parseCoordinateText(`${lastMatch[1]},${lastMatch[2]}`);
}

function extractDirDataWaypointCoords(
  rawUrl: string,
): { lat: number; lng: number }[] {
  const matches = Array.from(
    rawUrl.matchAll(/!2m2!1d(-?\d+(?:\.\d+)?)!2d(-?\d+(?:\.\d+)?)/g),
  );
  return matches
    .map((m) => parseCoordinateText(`${m[2]},${m[1]}`))
    .filter((item): item is { lat: number; lng: number } => Boolean(item));
}

export function extractPlaceAndAddress(rawSegment: string): ParsedRoutePointInfo {
  let text = String(rawSegment || '')
    .replace(/^(?:via|loc):/i, '')
    .trim();
  if (!text || text === "''" || text === '""') {
    return { label: '', address: '', prefectureCode: '', coords: null };
  }

  let coords: { lat: number; lng: number } | null = null;
  const labeledCoords = parseCoordinateWithLabel(text);
  if (labeledCoords) {
    coords = labeledCoords.coords;
    text = labeledCoords.label;
  }

  const directCoords = parseCoordinateText(text);
  if (directCoords) {
    return {
      label: text,
      address: '',
      prefectureCode: '',
      coords: directCoords,
    };
  }

  const cleaned = text
    .replace(/^(?:日本|Japan)[\s,、]+/i, '')
    .trim();

  if (!cleaned) {
    return { label: '', address: '', prefectureCode: '', coords };
  }

  let label = cleaned;
  let address = '';

  const postalMatch = cleaned.match(/〒\s*\d{3}-?\d{4}/);
  if (postalMatch && postalMatch.index !== undefined) {
    const beforePostal = cleaned
      .slice(0, postalMatch.index)
      .replace(/[、,\s]+$/g, '')
      .trim();
    const afterPostal = cleaned
      .slice(postalMatch.index + postalMatch[0].length)
      .replace(/^[、,\s]+/g, '')
      .trim();

    if (beforePostal && afterPostal) {
      label = beforePostal;
      address = afterPostal;
    } else if (afterPostal) {
      label = afterPostal;
      address = afterPostal;
    } else if (beforePostal) {
      label = beforePostal;
    }
  } else {
    let earliestPrefIndex = -1;
    for (const prefecture of prefectures) {
      const idx = cleaned.indexOf(prefecture.name);
      if (idx !== -1 && (earliestPrefIndex === -1 || idx < earliestPrefIndex)) {
        earliestPrefIndex = idx;
      }
    }

    if (earliestPrefIndex > 0) {
      const beforePref = cleaned.slice(0, earliestPrefIndex);
      const hasSeparator = /[、,\s]$/.test(beforePref);
      const trimmedBefore = beforePref.replace(/[、,\s]+$/g, '').trim();
      const addrPart = cleaned.slice(earliestPrefIndex).trim();

      if (hasSeparator && trimmedBefore) {
        label = trimmedBefore;
        address = addrPart;
      } else {
        label = cleaned;
        address = addrPart;
      }
    } else if (earliestPrefIndex === 0) {
      label = cleaned;
      address = cleaned;
    }
  }

  const prefectureCode = matchPrefectureCodeFromAddress(address || label);

  return {
    label,
    address,
    prefectureCode,
    coords,
  };
}

export function parseGoogleMapsRouteUrl(
  rawUrl: string | null | undefined,
): ParsedGoogleMapsRoute {
  const emptyResult: ParsedGoogleMapsRoute = {
    isValidGoogleMapsUrl: false,
    isShortenedUrl: false,
    hasParsedRoute: false,
    start: '',
    goal: '',
    waypoints: [],
    startPoint: null,
    goalPoint: null,
    waypointPoints: [],
    destinationAddressCandidate: '',
    destinationCoords: null,
    detectedPrefectureCode: '',
    detectedSubPrefectureCodes: [],
  };

  const trimmed = normalizeGoogleMapsUrlInput(rawUrl);
  if (!trimmed || !isGoogleMapsUrl(trimmed)) {
    return emptyResult;
  }

  try {
    const url = new URL(trimmed);
    const isShortened = isShortenedGoogleMapsUrlObj(url);

    if (isShortened) {
      return {
        ...emptyResult,
        isValidGoogleMapsUrl: true,
        isShortenedUrl: true,
      };
    }

    let rawStart = '';
    let rawGoal = '';
    let rawWaypoints: string[] = [];

    // 1. Maps URLs API (?origin=...&destination=...&waypoints=...)
    const originParam = url.searchParams.get('origin');
    const destinationParam = url.searchParams.get('destination');
    const waypointsParam = url.searchParams.get('waypoints');
    if (originParam || destinationParam) {
      rawStart = originParam ? decodeLocationSegment(originParam) : '';
      rawGoal = destinationParam ? decodeLocationSegment(destinationParam) : '';
      if (waypointsParam) {
        rawWaypoints = waypointsParam
          .split('|')
          .map((item) => decodeLocationSegment(item))
          .filter(Boolean);
      }
    }

    // 2. Classic directions params (?saddr=...&daddr=...)
    if (!rawStart && !rawGoal) {
      const saddr = url.searchParams.get('saddr');
      const daddr = url.searchParams.get('daddr');
      if (saddr || daddr) {
        rawStart = saddr ? decodeLocationSegment(saddr) : '';
        if (daddr) {
          const parts = decodeLocationSegment(daddr)
            .split(/\s+to:/i)
            .map((part) => part.trim())
            .filter(Boolean);
          if (parts.length > 0) {
            rawGoal = parts[parts.length - 1];
            rawWaypoints = parts.slice(0, -1);
          }
        }
      }
    }

    // 3. Path-based /maps/dir/origin/.../destination/@...
    if (!rawStart && !rawGoal && url.pathname.includes('/maps/dir/')) {
      const dirTail = url.pathname.split('/maps/dir/')[1] || '';
      const rawSegments = dirTail.split('/');
      const cleanedSegments: string[] = [];

      for (const segment of rawSegments) {
        if (!segment) {
          if (cleanedSegments.length === 0) {
            cleanedSegments.push('');
          }
          continue;
        }
        if (
          segment.startsWith('@') ||
          segment.startsWith('data=') ||
          segment.startsWith('am=') ||
          segment.startsWith('entry=') ||
          segment.startsWith('!')
        ) {
          break;
        }
        cleanedSegments.push(decodeLocationSegment(segment));
      }

      if (cleanedSegments.length >= 2) {
        rawStart = cleanedSegments[0];
        rawGoal = cleanedSegments[cleanedSegments.length - 1];
        rawWaypoints = cleanedSegments.slice(1, -1).filter(Boolean);
      } else if (cleanedSegments.length === 1 && cleanedSegments[0]) {
        rawGoal = cleanedSegments[0];
      }
    }

    // 4. Place / Search URLs (/maps/place/..., /maps/search/..., ?query=..., ?q=...)
    if (!rawGoal && url.pathname.includes('/maps/place/')) {
      const placeTail = url.pathname.split('/maps/place/')[1] || '';
      const placeSegment = placeTail
        .split('/')
        .find(
          (segment) =>
            segment &&
            !segment.startsWith('@') &&
            !segment.startsWith('data=') &&
            !segment.startsWith('!'),
        );
      if (placeSegment) {
        rawGoal = decodeLocationSegment(placeSegment);
      }
    }

    if (!rawGoal && url.pathname.includes('/maps/search/')) {
      const searchTail = url.pathname.split('/maps/search/')[1] || '';
      const searchSegment = searchTail
        .split('/')
        .find(
          (segment) =>
            segment &&
            !segment.startsWith('@') &&
            !segment.startsWith('data=') &&
            !segment.startsWith('!'),
        );
      if (searchSegment) {
        rawGoal = decodeLocationSegment(searchSegment);
      }
    }

    if (!rawGoal) {
      const queryParam =
        url.searchParams.get('query') || url.searchParams.get('q');
      if (queryParam) {
        rawGoal = decodeLocationSegment(queryParam);
      }
    }

    const startPointRaw = rawStart ? extractPlaceAndAddress(rawStart) : null;
    const startPoint =
      startPointRaw && (startPointRaw.label || startPointRaw.address)
        ? startPointRaw
        : null;

    const goalPointRaw = rawGoal ? extractPlaceAndAddress(rawGoal) : null;
    const goalPoint =
      goalPointRaw && (goalPointRaw.label || goalPointRaw.address)
        ? goalPointRaw
        : null;

    const waypointPoints = rawWaypoints
      .map((wp) => extractPlaceAndAddress(wp))
      .filter((point) => Boolean(point.label || point.address));

    const dataWaypointCoords = extractDirDataWaypointCoords(trimmed);
    const orderedPoints = [startPoint, ...waypointPoints, goalPoint].filter(
      (pt): pt is ParsedRoutePointInfo => Boolean(pt),
    );
    if (
      dataWaypointCoords.length > 0 &&
      dataWaypointCoords.length === orderedPoints.length
    ) {
      orderedPoints.forEach((pt, idx) => {
        if (!pt.coords) {
          pt.coords = dataWaypointCoords[idx];
        }
      });
    }

    const start = startPoint?.label || '';
    const goal = goalPoint?.label || '';
    const waypoints = waypointPoints.map((point) => point.label);

    const labeledQueryCoords = rawGoal ? parseCoordinateWithLabel(rawGoal)?.coords : null;
    const goalCoords =
      goalPoint?.coords ||
      labeledQueryCoords ||
      parseCoordinateText(rawGoal) ||
      extractExactPinCoordinates(trimmed) ||
      extractCoordinatesFromPathAt(url.pathname);

    if (goalPoint && !goalPoint.coords && goalCoords) {
      goalPoint.coords = goalCoords;
    }

    const destinationAddressCandidate =
      goalPoint?.address ||
      (goal && !parseCoordinateText(goal) ? goal : '') ||
      startPoint?.address ||
      '';

    const prefCandidates = [
      goalPoint?.prefectureCode,
      ...waypointPoints.map((point) => point.prefectureCode),
      startPoint?.prefectureCode,
    ].filter((code): code is string => Boolean(code));

    const detectedPrefectureCode = prefCandidates[0] || '';
    const detectedSubPrefectureCodes = Array.from(
      new Set(prefCandidates.filter((code) => code !== detectedPrefectureCode)),
    );

    return {
      isValidGoogleMapsUrl: true,
      isShortenedUrl: false,
      hasParsedRoute: Boolean(start || goal || waypointPoints.length > 0),
      start,
      goal,
      waypoints,
      startPoint,
      goalPoint,
      waypointPoints,
      destinationAddressCandidate,
      destinationCoords: goalCoords,
      detectedPrefectureCode,
      detectedSubPrefectureCodes,
    };
  } catch {
    return emptyResult;
  }
}

export function parseGoogleMapsMetadataFallback(
  ogTitle: string,
  ogDescription: string,
): {
  startPoint: ParsedRoutePointInfo | null;
  goalPoint: ParsedRoutePointInfo | null;
} {
  const cleanedTitle = String(ogTitle || '')
    .replace(/\s*[-–|]\s*Google\s*(?:Maps|マップ)\s*$/i, '')
    .trim();

  if (!cleanedTitle) {
    return { startPoint: null, goalPoint: null };
  }

  const routeSplit =
    cleanedTitle.match(/^(.+?)\s+から\s+(.+)$/) ||
    cleanedTitle.match(/^(.+?)\s+to\s+(.+)$/i);

  if (routeSplit) {
    const startPoint = extractPlaceAndAddress(routeSplit[1]);
    const goalPoint = extractPlaceAndAddress(routeSplit[2]);
    return {
      startPoint: startPoint.label || startPoint.address ? startPoint : null,
      goalPoint: goalPoint.label || goalPoint.address ? goalPoint : null,
    };
  }

  const placeText = [cleanedTitle, ogDescription]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .join(' · ')
    .replace(/\s*·\s*/g, ' ');
  const goalPoint = extractPlaceAndAddress(placeText || cleanedTitle);
  return {
    startPoint: null,
    goalPoint: goalPoint.label || goalPoint.address ? goalPoint : null,
  };
}

export async function expandShortenedGoogleMapsUrl(
  rawUrl: string,
): Promise<ExpandedGoogleMapsResponse> {
  const response = await fetch('/api/expand-maps-url', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ url: rawUrl }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    expandedUrl?: string;
    ogTitle?: string;
    ogDescription?: string;
    error?: string;
  };

  if (!response.ok || !payload.expandedUrl) {
    throw new Error(
      payload.error ||
        '短縮URLを展開できませんでした。Googleマップの長いURLを貼り付けるか、手動で地点を入力してください。',
    );
  }

  return {
    expandedUrl: payload.expandedUrl,
    ogTitle: payload.ogTitle || '',
    ogDescription: payload.ogDescription || '',
  };
}
