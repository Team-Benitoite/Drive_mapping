import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import express, { type Request, type Response } from 'express';

const MAX_URL_LENGTH = 2048;
const MAX_REDIRECTS = 10;
const FETCH_TIMEOUT_MS = 8000;
const MAX_HTML_BYTES = 512 * 1024;

interface ExpandMapsResult {
  expandedUrl: string;
  ogTitle: string;
  ogDescription: string;
}

function isBlockedIpOrLocalhost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const stripped = lower.replace(/^\[|\]$/g, '');
  if (net.isIP(stripped) !== 0) {
    return true;
  }
  return false;
}

function isAllowedGoogleHost(url: URL, allowConsent = false): boolean {
  if (url.protocol !== 'https:') return false;
  if (isBlockedIpOrLocalhost(url.hostname)) return false;

  const hostname = url.hostname.toLowerCase();
  if (hostname === 'maps.app.goo.gl' || hostname === 'app.goo.gl') {
    return true;
  }
  if (hostname === 'goo.gl' || hostname === 'g.co') {
    return url.pathname.startsWith('/maps');
  }
  if (allowConsent && hostname === 'consent.google.com') {
    return true;
  }
  const googleDomain = /^(?:www\.|maps\.)?google\.[a-z]{2,}(?:\.[a-z]{2,})?$/.test(
    hostname,
  );
  if (!googleDomain) return false;
  return hostname.startsWith('maps.google.') || url.pathname.startsWith('/maps');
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
    if (!isAllowedGoogleHost(parsed, false)) {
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
      if (isAllowedGoogleHost(resolved, false) && !isShortenerHost(resolved)) {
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
    return isAllowedGoogleHost(resolved, false) ? resolved : null;
  } catch {
    return null;
  }
}

async function readBodyBounded(response: globalThis.Response): Promise<string> {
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
        total += value.byteLength;
        result += decoder.decode(value, { stream: true });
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

  for (let hop = 0; hop < MAX_REDIRECTS; hop += 1) {
    const response = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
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

      const unwrapped = unwrapConsentUrl(nextUrl);
      if (unwrapped) {
        currentUrl = unwrapped;
        continue;
      }

      if (!isAllowedGoogleHost(nextUrl, true)) {
        break;
      }
      currentUrl = nextUrl;
      continue;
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

function parseServerCliOptions(): { port: number; host: string } {
  const args = process.argv.slice(2);
  let port = Number(process.env.PORT) || 3000;
  let host = '0.0.0.0';

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--port' && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        port = parsed;
      }
      i += 1;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isFinite(parsed) && parsed > 0) {
        port = parsed;
      }
    } else if (arg === '--host' && args[i + 1]) {
      host = args[i + 1];
      i += 1;
    } else if (arg.startsWith('--host=')) {
      host = arg.slice('--host='.length);
    }
  }

  return { port, host };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.post('/api/expand-maps-url', async (req: Request, res: Response) => {
    const body = req.body as { url?: unknown } | undefined;
    const validUrl = normalizeInputUrl(body?.url);
    if (!validUrl) {
      res.status(400).json({
        error:
          '有効なGoogleマップURL（https://maps.app.goo.gl/... または https://www.google.com/maps/...）を指定してください。',
      });
      return;
    }

    try {
      const result = await expandGoogleMapsUrl(validUrl);
      res.json(result);
    } catch {
      res.status(502).json({
        error: '短縮URLの展開に失敗しました。時間をおいて再度お試しください。',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexPath = path.join(distDir, 'index.html');
    const loginConfirmPath = path.join(distDir, 'login-confirm.html');

    app.use(express.static(distDir));
    app.use((req: Request, res: Response, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      if (req.path === '/login-confirm.html' && fs.existsSync(loginConfirmPath)) {
        res.sendFile(loginConfirmPath);
        return;
      }
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
        return;
      }
      res.status(404).send('Not Found');
    });
  }

  const { port, host } = parseServerCliOptions();
  app.listen(port, host, () => {
    console.log(`Server listening on http://${host}:${port}`);
  });
}

void startServer();
