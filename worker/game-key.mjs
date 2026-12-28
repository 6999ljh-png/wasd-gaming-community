import catalog from '../src/utils/catalog.json' with {type:'json'};
// The only values compiled into SQL are from the packaged catalog. Column
// expressions come exclusively from static call sites, never HTTP inputs.
const lower=name=>name.toLowerCase().replaceAll(' ','');
const labels=new Map(catalog.flatMap(g=>[g.title,g.tw,g.en,g.id,...g.aliases].map(x=>[lower(x),g.id])));
const cases=[...labels].filter(([name,id])=>id!==name)
  .map(([name,id])=>"WHEN '"+name.replaceAll("'","''")+"' THEN '"+id+"'").join(' ');
export const gameKey=column=>"CASE lower(replace("+column+",' ','')) "+cases+" ELSE lower(replace("+column+",' ','')) END";
export const gameId=name=>labels.get(lower(name));
export function namesForGames(requested){
  const ids=new Set(requested.map(gameId).filter(Boolean));
  return [...new Set([...requested,...[...labels].flatMap(([label,id])=>ids.has(id)?[label]:[])])];
}
