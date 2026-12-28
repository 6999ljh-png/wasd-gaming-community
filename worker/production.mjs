import production from '../deploy/production.json' with { type:'json' };
export const managedOrigin = origin => production.origins.includes(origin);
export const managed = target => !!target && managedOrigin(target.origin) && target.storage === production.storage;
export function nextTarget(active) {
  if (active && !managed(active)) throw Error('Unexpected live Worker or D1 identity');
  const [a,b] = production.origins;
  return {origin:active?.origin===a ? b : a, storage:production.storage};
}
