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

export const GAME_ID_MAPPING: Record<string, string> = {
  'lol': 'lol',
  'valorant': 'valorant',
  'apex': 'apex',
  'ow2': 'overwatch',
  'genshin': 'genshin',
  'minecraft': 'minecraft',
  'cs2': 'csgo',  // 保留已有玩家资料中的偏好 ID
  'dota2': 'dota2',
};
