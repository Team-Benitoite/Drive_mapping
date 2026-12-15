const MAX_URL_LENGTH = 2048;
const MAX_REDIRECTS = 6;
const FETCH_TIMEOUT_MS = 8000;
const MAX_HTML_BYTES = 512 * 1024;

interface ExpandMapsResult {
  expandedUrl: string;
  ogTitle: string;
  ogDescription: string;
}

// Follow only HTTPS Maps redirects, never arbitrary URLs supplied by a shortener.
function isAllowedGoogleHost(url: URL): boolean {
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  if (url.hostname === 'maps.app.goo.gl' || url.hostname === 'app.goo.gl') return true;
  if (url.hostname === 'goo.gl' || url.hostname === 'g.co') return /^\/maps(?:\/|$)/.test(url.pathname);
  return /^(?:www\.|maps\.)?google\.(?:com|co\.jp)$/.test(url.hostname)
    && (url.hostname.startsWith('maps.') || /^\/maps(?:\/|$)/.test(url.pathname));
}

function normalizeInputUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate.replace(/^\/+/, '')}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:') {
      parsed.protocol = 'https:';
    }
    if (!isAllowedGoogleHost(parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function isShortenerHost(url: URL): boolean {
  const hostname = url.hostname.toLowerCase();
  return (
    hostname === 'maps.app.goo.gl' ||
    hostname === 'app.goo.gl' ||
    hostname === 'goo.gl' ||
    hostname === 'g.co'
  );
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .trim();
}

function extractMetaContent(html: string, attrName: string, attrValue: string): string {
  const escapedValue = attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patternA = new RegExp(
    `<meta[^>]*\\b${attrName}=["']${escapedValue}["'][^>]*\\bcontent=["']([^"']*)["'][^>]*>`,
    'i',
  );
  const patternB = new RegExp(
    `<meta[^>]*\\bcontent=["']([^"']*)["'][^>]*\\b${attrName}=["']${escapedValue}["'][^>]*>`,
    'i',
  );
  const match = html.match(patternA) || html.match(patternB);
  return match?.[1] ? decodeHtmlEntities(match[1]) : '';
}

function extractRedirectFromHtml(html: string, baseUrl: URL): URL | null {
  const canonicalMatch =
    html.match(/<link[^>]*\brel=["']canonical["'][^>]*\bhref=["']([^"']+)["'][^>]*>/i) ||
    html.match(/<link[^>]*\bhref=["']([^"']+)["'][^>]*\brel=["']canonical["'][^>]*>/i);
  const ogUrl = extractMetaContent(html, 'property', 'og:url');
  const refreshMatch = html.match(
    /<meta[^>]*\bhttp-equiv=["']refresh["'][^>]*\bcontent=["'][^"']*url=([^"';>\s]+)["'][^>]*>/i,
  );
  const embeddedGoogleMaps = html.match(
    /https:\/\/(?:www\.|maps\.)?google\.[a-z]{2,}(?:\.[a-z]{2,})?\/maps[^\s"'<>\\]+/i,
  );

  const candidates = [
    refreshMatch?.[1] ? decodeHtmlEntities(refreshMatch[1]) : '',
    ogUrl,
    canonicalMatch?.[1] ? decodeHtmlEntities(canonicalMatch[1]) : '',
    embeddedGoogleMaps?.[0] ? decodeHtmlEntities(embeddedGoogleMaps[0]) : '',
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      const resolved = new URL(candidate, baseUrl);
      if (resolved.protocol === 'http:') {
        resolved.protocol = 'https:';
      }
      if (isAllowedGoogleHost(resolved) && !isShortenerHost(resolved)) {
        return resolved;
      }
    } catch {
      // Ignore malformed candidate URLs in HTML
    }
  }
  return null;
}

function unwrapConsentUrl(url: URL): URL | null {
  if (url.hostname.toLowerCase() !== 'consent.google.com') {
    return null;
  }
  const target = url.searchParams.get('continue');
  if (!target) return null;
  try {
    const resolved = new URL(target);
    if (resolved.protocol === 'http:') {
      resolved.protocol = 'https:';
    }
    return isAllowedGoogleHost(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

async function readBodyBounded(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let result = '';
  try {
    while (total < MAX_HTML_BYTES) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        result += decoder.decode(value.subarray(0, MAX_HTML_BYTES - total), { stream: true });
        total += value.byteLength;
      }
    }
    result += decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
  return result;
}

function isGenericMapsTitle(title: string): boolean {
  const normalized = title.trim().toLowerCase();
  return (
    !normalized ||
    normalized === 'google maps' ||
    normalized === 'google マップ' ||
    normalized === 'google'
  );
}

async function expandGoogleMapsUrl(initialUrl: URL): Promise<ExpandMapsResult> {
  let currentUrl = initialUrl;
  let finalHtml = '';
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const visited = new Set<string>();

  for (let hop = 0; hop < MAX_REDIRECTS; hop += 1) {
    if (visited.has(currentUrl.href)) throw new Error('Redirect loop');
    visited.add(currentUrl.href);

    // A directions redirect already contains all the stops. Fetching the map
    // again can replace it with a consent screen or a generic Maps page.
    if (!isShortenerHost(currentUrl) && (
      currentUrl.pathname.includes('/maps/dir/') ||
      currentUrl.searchParams.has('destination') || currentUrl.searchParams.has('daddr')
    )) {
      return { expandedUrl: currentUrl.href, ogTitle: '', ogDescription: '' };
    }
    const response = await fetch(currentUrl.href, {
      method: 'GET',
      redirect: 'manual',
      signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location) break;

      const nextUrl = new URL(location, currentUrl);
      if (nextUrl.protocol === 'http:') {
        nextUrl.protocol = 'https:';
      }

      const target = unwrapConsentUrl(nextUrl) ?? nextUrl;
      if (!isAllowedGoogleHost(target)) throw new Error('Invalid Maps redirect');
      currentUrl = target;
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('Maps request failed');
    }
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      finalHtml = await readBodyBounded(response);
      if (isShortenerHost(currentUrl)) {
        const htmlTarget = extractRedirectFromHtml(finalHtml, currentUrl);
        if (htmlTarget) {
          currentUrl = htmlTarget;
          continue;
        }
      }
    } else {
      await response.body?.cancel().catch(() => {});
    }
    break;
  }

  if (isShortenerHost(currentUrl)) throw new Error('Unresolved Maps link');

  let ogTitle = '';
  let ogDescription = '';

  if (finalHtml) {
    const rawTitle =
      extractMetaContent(finalHtml, 'property', 'og:title') ||
      extractMetaContent(finalHtml, 'itemprop', 'name') ||
      (finalHtml.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]
        ? decodeHtmlEntities(finalHtml.match(/<title[^>]*>([^<]+)<\/title>/i)![1])
        : '');
    if (rawTitle && !isGenericMapsTitle(rawTitle)) {
      ogTitle = rawTitle;
    }

    const rawDesc =
      extractMetaContent(finalHtml, 'property', 'og:description') ||
      extractMetaContent(finalHtml, 'itemprop', 'description') ||
      '';
    if (
      rawDesc &&
      !rawDesc.includes('Find local businesses, view maps') &&
      !rawDesc.includes('Google マップで地図を検索')
    ) {
      ogDescription = rawDesc;
    }
  }

  return {
    expandedUrl: currentUrl.toString(),
    ogTitle,
    ogDescription,
  };
}

export async function resolveMapsRequest(input: unknown): Promise<Response> {
  const url = normalizeInputUrl(input);
  if (!url) {
    return Response.json({ error: '有効なGoogleマップの共有URLを入力してください。' }, { status: 400 });
  }
  try {
    const result = await expandGoogleMapsUrl(url);
    return Response.json(result);
  } catch {
    return Response.json({
      error: '短縮URLを展開できませんでした。Googleマップでルートの共有リンクをコピーし直してください。',
    }, { status: 502 });
  }
}
