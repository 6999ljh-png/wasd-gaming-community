// Both the fetch targets and the public article routes come from this list.
// Never follow publisher redirects or reuse a URL provided by a client.
const steam={cs2:730,apex:1172470,ow2:2357570,dota2:570,delta:2507950,naraka:1203220,
  pubg:578080,itt:1426210,dst:322330,siege:359550,cook:728880,pal:1623730,stardew:413150};
const site=(label,url,path,feed=path?url:null)=>({label,url,path,feed});
const riot=/^\/zh-tw\/news\/game-updates\/[a-z0-9_-]+\/?$/i;
export const publishers={
  ...Object.fromEntries(Object.entries(steam).map(([game,id])=>[game,site('Steam 官方公告',
    `https://store.steampowered.com/news/app/${id}`,new RegExp(`^/news/app/${id}/view/[0-9]+/?$`),
    `https://store.steampowered.com/feeds/news/app/${id}/?l=schinese`)])),
  lol:site('Riot Games','https://www.leagueoflegends.com/zh-tw/news/tags/patch-notes/',riot),
  valorant:site('Riot Games','https://playvalorant.com/zh-tw/news/game-updates/',riot),
  rift:site('Riot Games','https://wildrift.leagueoflegends.com/zh-tw/news/game-updates/',riot),
  minecraft:site('Minecraft 官网','https://www.minecraft.net/en-us/articles',
    /^\/en-us\/article\/[a-z0-9-]+\/?$/i,'https://www.minecraft.net/en-us/feeds/community-content/rss'),
  fortnite:site('Epic Games','https://www.fortnite.com/news?lang=zh-CN',/^\/news\/[a-z0-9-]+\/?$/i),
  eggy:site('网易游戏','https://party.163.com/',/^\/official\/\d{8}\/\d+_\d+\.html$/),
  idv:site('网易游戏','https://id5.163.com/news/update/',/^\/news\/update\/\d{8}\/\d+_\d+\.html$/),
  genshin:site('HoYoverse','https://genshin.hoyoverse.com/zh-tw/news'),
  honor:site('王者荣耀官网','https://pvp.qq.com/web201706/newsindex.shtml'),
  spatula:site('金铲铲之战官网','https://jcc.qq.com/'),
  peace:site('和平精英官网','https://gp.qq.com/')
};
const entities={apos:"'",quot:'"',amp:'&',lt:'<',gt:'>',nbsp:' '};
function plain(title){
  if(typeof title!=='string'||title.length>1800)return '';
  return title.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]*>/g,'')
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi,(raw,key)=>{
      if(Object.hasOwn(entities,key))return entities[key];
      const n=Number(key.slice(1).replace(/^x/i,'0x'));
      return key[0]==='#'&&n>0&&n<=0x10ffff?String.fromCodePoint(n):raw;
    }).replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,180);
}

export function headlines(game,input,now){
  const source=publishers[game],seen=new Map();
  if(!source?.feed||typeof input!=='string')return [];
  function include(value,href,time){
    const title=plain(value);
    const published=typeof time==='number'?time:Date.parse(time);
    if(!title||!Number.isFinite(published)||published>now||published<1262304000000||
      typeof href!=='string'||href.length>720)return;
    let url;
    try{url=new URL(href,source.url);}catch{return;}
    if(url.origin!==new URL(source.url).origin||url.username||url.password||!source.path.test(url.pathname))return;
    url.search=game==='fortnite'?'?lang=zh-CN':'';
    url.hash='';
    if(!seen.has(url.href))seen.set(url.href,{title,url:url.href,published});
  }
  if(Object.hasOwn(steam,game)||game==='minecraft'){
    for(const entry of input.split('<item>').slice(1,41)){
      const block=entry.split('</item>')[0];
      const title=block.match(/<title>([\s\S]{1,800}?)<\/title>/)?.[1];
      const href=game==='minecraft'?block.match(/<a10:link href="([^"]+)"/)?.[1]:
        block.match(/<guid[^>]*>([^<]+)<\/guid>/)?.[1]||plain(block.match(/<link>([\s\S]{1,500}?)<\/link>/)?.[1]);
      include(title,href,block.match(/<pubDate>([^<]+)<\/pubDate>/)?.[1]);
    }
  }else if(source.path===riot){
    const payload=input.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
    if(!payload)return [];
    let blades;
    try{blades=JSON.parse(payload)?.props?.pageProps?.page?.blades;}catch{return [];}
    if(Array.isArray(blades))for(const blade of blades){
      if(Array.isArray(blade?.items))for(const item of blade.items){
        include(item?.title,item?.action?.payload?.url,item?.publishedAt);
      }
    }
  }else if(game==='fortnite'){
    const entries=input.matchAll(/(\d{4})年(\d{1,2})月(\d{1,2})日<\/span><\/span><a [^>]{1,480}?href="([^"]+)"[^>]*><h3[^>]*>([\s\S]{1,1000}?)<\/h3>/g);
    for(const [,year,month,day,href,title] of entries)include(title.split('<div')[0],href,Date.UTC(+year,+month-1,+day));
  }else if(game==='eggy'){
    for(const [,href,y,m,d,title] of input.matchAll(/<p class="url">(https:\/\/party\.163\.com\/official\/(\d{4})(\d\d)(\d\d)\/[^<]+)<\/p>\s*<p class="title">([^<]+)<\/p>/g))
      include(title,href,Date.UTC(+y,+m-1,+d));
  }else if(game==='idv'){
    for(const [,href,y,m,d,title] of input.matchAll(/<a href="(\/\/id5\.163\.com\/news\/update\/(\d{4})(\d\d)(\d\d)\/[^"]+)"[^>]*>\s*<p>(?:<i>[^<]+<\/i>)?([^<]+)<\/p>/g))
      include(title,href,Date.UTC(+y,+m-1,+d));
  }
  return [...seen.values()].sort((a,b)=>b.published-a.published).slice(0,5);
}
