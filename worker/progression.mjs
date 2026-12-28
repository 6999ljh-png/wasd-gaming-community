// Calendar boundaries use the same clock on every client, including devices
// in other time zones. ISO weeks start on Monday (1970-01-01 was Thursday).
export const dayMs=86400000,offset=8*3600000;
export const dayOf=now=>Math.floor((now+offset)/dayMs);
export const startOf=day=>day*dayMs-offset;
export function periodStart(period,now) {
  const day=dayOf(now);
  if(period==='week')return startOf(day-((day+3)%7));
  if(period==='month'){
    const d=new Date(now+offset);
    return Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1)-offset;
  }
  return 0;
}

export function achievements(row){
  const badges=[
    ['debut',row.postsCount,1],['curious',row.gamesCount,3],['friendly',row.commentsCount,5],
    ['popular',row.likesReceived,10],['regular',row.best,7],['veteran',row.checkins,30],
    ['active',row.completed,10],['writer',row.postsCount,20]
  ];
  return badges.map(([id,value,goal])=>({id,value:value||0,goal,unlocked:value>=goal}));
}
export const selectedTitle=row=>row.title&&achievements(row).some(b=>b.id===row.title&&b.unlocked)?row.title:'';
