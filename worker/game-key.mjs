// Match supported post labels to the same keys used by the queue. Column
// names come only from static SQL in the caller.
export const gameKey=column=>`CASE lower(replace(${column},' ',''))
  WHEN '英雄联盟' THEN 'lol' WHEN '英雄聯盟' THEN 'lol' WHEN 'leagueoflegends' THEN 'lol'
  WHEN '无畏契约' THEN 'valorant' WHEN '特戰英豪' THEN 'valorant'
  WHEN '瓦罗兰特' THEN 'valorant' WHEN '瓦洛兰特' THEN 'valorant'
  WHEN 'csgo' THEN 'cs2' WHEN 'cs:go' THEN 'cs2'
  WHEN 'apex英雄' THEN 'apex' WHEN 'apexlegends' THEN 'apex'
  WHEN '原神' THEN 'genshin' WHEN 'genshinimpact' THEN 'genshin'
  WHEN '守望先锋2' THEN 'ow2' WHEN '鬥陣特攻2' THEN 'ow2' WHEN '守望先锋' THEN 'ow2'
  WHEN 'overwatch2' THEN 'ow2' WHEN 'overwatch' THEN 'ow2'
  WHEN '我的世界' THEN 'minecraft' ELSE lower(replace(${column},' ','')) END`;
