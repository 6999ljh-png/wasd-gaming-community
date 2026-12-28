import { games } from './games';
import { communityApi } from './communityApi';

export async function updateGamePreferences(gameId: string, token: string, userId: string) {
  try {
    const data = await communityApi<{ gamePreferences: string[] }>(
      token, '/users/' + userId + '/game-preferences', { gameId },
    );
    return data.gamePreferences;
  } catch {
    return null;
  }
}

// Preserve old preference IDs so returning players keep the same library.
export const GAME_ID_MAPPING:Record<string,string>=Object.fromEntries(
  games.map(g=>[g.id,g.id==='cs2'?'csgo':g.id==='ow2'?'overwatch':g.id]));
