import { apiBase } from './runtime';

export class CommunityError extends Error {
  constructor(readonly status: number) {
    super(`Community request failed (${status})`);
  }
}

export async function communityApi<T>(
  _token: string,
  path: string,
  body?: object,
  method = body ? 'POST' : 'GET',
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(apiBase + path, {
      method,
      headers: {
        'Accept': 'application/json',
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) {
      if (response.status === 401 && !path.startsWith('/session') && path !== '/auth/user') {
        window.dispatchEvent(new Event('wasd-expired'));
      }
      throw new CommunityError(response.status);
    }
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}
