import catalog from '../src/utils/catalog.json' with {type:'json'};
import fields from '../src/utils/fields.json' with {type:'json'};
import {requireThat} from './db.mjs';

export function rulesFor(game,value={}){
  const g=catalog.find(row=>row.id===game);
  requireThat(g&&value&&typeof value==='object'&&!Array.isArray(value));
  const result={};
  for(const [k,v] of Object.entries(value)){
    requireThat(typeof v==='string'&&(k==='platform'?g.platform.includes(v):
      g.rules.includes(k)&&Object.hasOwn(fields[k].options,v)));
    result[k]=v;
  }
  requireThat(!result.map||result.operation==='extraction');
  requireThat(!(game==='minecraft'&&result.edition==='java'&&result.platform&&result.platform!=='pc'));
  if(result.edition==='java')result.platform='pc';
  return JSON.stringify(result);
}
export const maxTeam=game=>catalog.find(g=>g.id===game)?.maxPlayers??5;
export function withRules({rules,...item}){
  return rules&&rules!=='{}'?{...item,rules:JSON.parse(rules)}:item;
}
// Unspecified fields are wildcards in duo searches. Two selected lanes
// must complement one another. A squad quick fill must instead actually
// offer each requested feature, so a later entrant cannot change the deal.
export const duoFit=(left,right)=>`NOT EXISTS(
  SELECT 1 FROM json_each(${left}) a JOIN json_each(${right}) b ON a.key=b.key
    WHERE CASE WHEN a.key='lane' THEN a.value=b.value ELSE a.value<>b.value END)`;
export const squadFit=`NOT EXISTS(SELECT 1 FROM json_each(?) a
  WHERE NOT EXISTS(SELECT 1 FROM json_each(s.rules) b WHERE a.key=b.key AND a.value=b.value))`;
