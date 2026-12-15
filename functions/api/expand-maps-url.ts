import { resolveMapsRequest } from '../../server/expandMapsUrl';

export async function onRequestPost({ request }: { request: Request }): Promise<Response> {
  if (!request.headers.get('content-type')?.includes('application/json') ||
      Number(request.headers.get('content-length')) > 16 * 1024) {
    return Response.json({ error: 'リクエストの形式が正しくありません。' }, { status: 400 });
  }
  const body = await request.json().catch(() => null) as { url?: unknown } | null;
  return resolveMapsRequest(body?.url);
}
