import { projectId } from './supabase/info';

export class CommunityError extends Error {
  constructor(readonly status: number) {
    super(`Community request failed (${status})`);
  }
}

export async function communityApi<T>(
  token: string,
  path: string,
  body?: object,
  method = body ? 'POST' : 'GET',
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(`https://${projectId}.supabase.co/functions/v1/make-server-b33c7dce${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) throw new CommunityError(response.status);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}
