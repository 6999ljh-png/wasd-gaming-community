// These official lists expose a mixture of local timestamps and calendar
// dates. Reject missing and impossible dates rather than inventing "now".
const months='January February March April May June July August September October November December'.split(' ');
function calendar(year,month,day,hour=0,minute=0,second=0){
  const t=Date.UTC(year,month-1,day,hour,minute,second),d=new Date(t);
  return d.getUTCFullYear()===year&&d.getUTCMonth()===month-1&&d.getUTCDate()===day&&
    d.getUTCHours()===hour&&d.getUTCMinutes()===minute&&d.getUTCSeconds()===second?t:NaN;
}
function chinaTime(value){
  const date=typeof value==='string'&&value.match(/^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)(?::(\d\d))?$/);
  if(!date)return NaN;
  const [,y,m,d,h,min,s='0']=date;
  return calendar(+y,+m,+d,+h,+min,+s)-8*3600000;
}

function gameList(game,input,include){
  let payload;
  try{payload=JSON.parse(input);}catch{return;}
  if(game==='genshin'){
    const list=payload?.data?.list;
    if(payload?.retcode!==0||!Array.isArray(list))return;
    for(const post of list.slice(0,10)){
      const id=post?.iInfoId;
      // The same list carries external video and campaign links.
      if(!Number.isSafeInteger(id)||id<=0||post.sUrl)continue;
      include(post.sTitle,'/zh-tw/news/detail/'+id,chinaTime(post.dtStartTime));
    }
  }else{
    const list=payload?.data?.items;
    if(payload?.status!==0||!Array.isArray(list))return;
    for(const post of list.slice(0,5)){
      // iDocID exceeds Number.MAX_SAFE_INTEGER. Preserve every digit in the
      // publisher's hash route, ignoring redirects and other channel tags.
      const id=post?.iDocID;
      if(typeof id!=='string'||!/^[1-9]\d{0,19}$/.test(id)||post.sRedirectURL||post.sUrl||
        typeof post.sTagIds!=='string'||!post.sTagIds.split(',').includes('116054'))continue;
      include(post.sTitle,'/#/news/'+id,chinaTime(post.sIdxTime));
    }
  }
}

// Only the article carries the publication date. Titles often mention a
// different day. Take up to five unique numeric IDs from the official index,
// and construct fixed same-site requests, never fetching a supplied href.
const honorUrl=id=>'https://pvp.qq.com/gicp/news/651/'+id+'.html';
export function honorArticles(input){
  const ids=section=>{
    const block=input.split('<h2>'+section+'</h2>')[1]?.split('</ul>')[0]||'';
    return [...block.replace(/<!--[\s\S]*?-->/g,'').matchAll(/href="https:\/\/pvp\.qq\.com\/web201706\/newsdetail\.shtml\?tid=([1-9]\d{4,9})"/g)].map(m=>m[1]);
  };
  const hot=ids('热门'),notices=ids('公告');
  return [...new Set([...hot.slice(0,3),...notices,...hot])].slice(0,5)
    .map(honorUrl);
}

// Regional copies of the index can lag behind one another. If the newest
// article regresses, recheck up to three newer documents individually.
// Rebuild URLs from validated IDs, never request an arbitrary cached link.
export function newerHonorArticles(index,verified,previous,now){
  if(!verified.length)return [];
  const latest=Math.max(...verified.map(item=>item.published));
  const extra=new Set();
  for(const item of previous.sort((a,b)=>b.published-a.published)){
    if(!(item.published>latest&&item.published<=now)||typeof item.url!=='string')continue;
    const id=item.url.match(/^https:\/\/pvp\.qq\.com\/gicp\/news\/651\/([1-9]\d{4,9})\.html$/)?.[1];
    if(id&&!index.includes(honorUrl(id)))extra.add(honorUrl(id));
    if(extra.size===3)break;
  }
  return [...extra];
}

export function announcements(game,input,include,articleUrl){
  if(game==='genshin'||game==='spatula')gameList(game,input,include);
  else if(game==='honor'){
    const header=input.split('<article>')[1]?.slice(0,1600);
    const title=header?.match(/<h1>([^<]{1,520})<\/h1>/)?.[1];
    const date=header?.match(/<time>\s*(\d{4})-(\d\d)-(\d\d)\s*<\/time>/);
    if(date)include(title,articleUrl,calendar(+date[1],+date[2],+date[3]));
  }else if(game==='peace'){
    for(const entry of input.split(/<a\s+href="/).slice(1,151)){
      const link=entry.match(/^(\/gicp\/news\/1134\/[1-9]\d*\.html)"\s+class="btn-new"/);
      if(!link)continue;
      const block=entry.slice(0,3800);
      const title=block.match(/<p class="text">([^<]{1,520})<\/p>/)?.[1];
      const date=block.match(/<p class="date">([^<]{1,30})<\/p>/)?.[1];
      include(title,link[1],chinaTime(date));
    }
  }else if(game==='fortnite'){
    for(const entry of input.split('class="document-list-card"').slice(1,41)){
      const block=entry.slice(0,3600).split('</a>')[0];
      const url=block.match(/^\s+href="([^"]{1,360})"/)?.[1];
      const title=block.match(/<p class="title">([^<]{1,400})<\/p>/)?.[1];
      const description=block.match(/<p class="description">([^<]{1,600})<\/p>/)?.[1];
      const date=description?.match(/\bon ([A-Z][a-z]+) (\d{1,2}), (\d{4})\b/);
      if(date&&title?.includes('Fortnite'))include(title,url,calendar(+date[3],months.indexOf(date[1])+1,+date[2]));
    }
  }
}
