import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bindings} from './site-db.mjs';
import {visitor} from './visitor.mjs';
import {honorArticles,newerHonorArticles} from '../worker/game-announcements.mjs';
import {headlines,publishers,newsCacheKey} from '../worker/official-sources.mjs';
import {refreshNews,readPublisher} from '../worker/news.mjs';

const now=Date.UTC(2026,11,29,9),hour=3600000;
const article=(game,body)=>headlines(game,JSON.stringify(body),now);
const epicUrl='https://dev.epicgames.com/documentation/fortnite/44-10-fortnite-ecosystem-updates-and-release-notes';
const card=(url,date='December 17, 2026')=>'<a class="document-list-card" href="'+url+'">'+
  '<p class="title">44.10 Fortnite Ecosystem Updates and Release Notes</p>'+
  '<p class="description">Find out what is new with the 44.10 release of Fortnite on '+date+'!</p></a>';

test('Epic version announcements use the release date and only the official notes route',()=>{
  const input=card(epicUrl+'?utm=other#top')+card(epicUrl)+card(epicUrl.replace('44-10','44-20'),'January 1, 2027')+
    card(epicUrl.replace('44-10','43-10'),'February 29, 2026')+card(epicUrl.replace('44-10','42-20'),'Foo 1, 2026')+
    card(epicUrl.replace('dev.epicgames.com','example.org'))+card(epicUrl.replace('fortnite/','unreal-engine/'));
  assert.deepEqual(headlines('fortnite',input,now),[
    {url:epicUrl,published:Date.UTC(2026,11,17),title:'44.10 Fortnite Ecosystem Updates and Release Notes'}
  ]);
});

test('independent Epic cache respects the former site cooldown and exposes only the active release',async()=>{
  const env=bindings(),{DB}=env;
  const cutoff=Date.now()+24*hour;
  DB.db.prepare("INSERT INTO news_cache(game,retry,outcome) VALUES('fortnite',?,'http_403')").run(cutoff);
  let calls=0;
  const fetchNotes=async(url,options)=>{
    calls++;
    assert.equal(url,publishers.fortnite.feed);
    assert.equal(new URL(url).host,'dev.epicgames.com');
    assert.equal(options.redirect,'manual');
    return new Response(card(epicUrl));
  };
  const at=Date.now();
  await Promise.all(Array.from({length:8},()=>refreshNews(DB,'fortnite',at,fetchNotes)));
  assert.equal(calls,1);
  const row=key=>DB.db.prepare('SELECT * FROM news_cache WHERE game=?').get(key);
  assert.equal(row('fortnite').retry,cutoff);
  assert.equal(row('fortnite').outcome,'http_403');
  assert.equal(row(newsCacheKey('fortnite')).outcome,'ok');
  const response=await visitor(env).ask('/forum/news?game=fortnite');
  assert.equal(response.directory.find(d=>d.game==='fortnite').url,'https://www.fortnite.com/news?lang=zh-CN');
  assert.equal(response.channels[0].archived,false);
  assert.deepEqual(response.channels[0].items,headlines('fortnite',card(epicUrl),now));
  assert.equal(response.channels[0].game,'fortnite');
  assert.ok(!JSON.stringify(response).includes('epic-releases'));
});

test('HoYoverse articles keep the original date across midnight and skip videos and unsafe IDs',()=>{
  const post={sTitle:'<strong>活動</strong> &amp; 公告',iInfoId:168522,dtStartTime:'2026-12-29 00:01:02',sUrl:''};
  const list=[post,null,post,{...post,iInfoId:168523,sUrl:'https://other.test'},
    {...post,iInfoId:'../external'},{...post,iInfoId:2,dtStartTime:'2026-12-29 17:00:01'},
    {...post,iInfoId:3,dtStartTime:'2026-02-30 12:00:00'},{...post,iInfoId:4,dtStartTime:'2026-12-28 24:00:00'}];
  assert.deepEqual(article('genshin',{retcode:0,data:{list}}),[
    {url:'https://genshin.hoyoverse.com/zh-tw/news/detail/168522',title:'活動 & 公告',published:Date.UTC(2026,11,28,16,1,2)}
  ]);
  assert.deepEqual(article('genshin',{retcode:-1,data:{list}}),[]);
  assert.deepEqual(headlines('genshin','<html>',now),[]);
});

test('Gold Spatula keeps the full string ID in the client route and accepts only announcement tags',()=>{
  const post={iDocID:'5258702461095106342',sTitle:'更新公告',sIdxTime:'2026-12-23 19:00:00',sTagIds:'118526,116054'};
  const items=[post,{...post,iDocID:'143#junk'},{...post,iDocID:Number(post.iDocID)},
    {...post,iDocID:'123',sTagIds:'1116054'},{...post,iDocID:'456',sRedirectURL:'//other.test'}];
  assert.deepEqual(article('spatula',{status:0,data:{items}}),[
    {url:'https://jcc.qq.com/#/news/5258702461095106342',title:'更新公告',published:Date.UTC(2026,11,23,11)}
  ]);
  assert.deepEqual(article('spatula',{status:1,data:{items}}),[]);
  assert.deepEqual(article('spatula',{status:0,data:{items:{}}}),[]);
});

test('GBK and GB2312 Tencent lists keep Chinese titles, exact dates and official news paths',async()=>{
  const cn=Buffer.from('b8fcd0c2b9abb8e6','hex');
  const text=await readPublisher(new Response(cn,{headers:{'Content-Type':'text/html; charset=GB2312'}}));
  assert.equal(text,'更新公告');
  const peace=(path,when)=>Buffer.concat([Buffer.from('<a href="'+path+'" class="btn-new"></a><div><p class="text">'),cn,
    Buffer.from('</p><p class="date">'+when+'</p></div>')]);
  const data=Buffer.concat([Buffer.from('<html><meta charset="gbk">'),
    peace('/gicp/news/1134/18985095.html','2026-12-26 10:00'),
    peace('/gicp/news/1134/543.html','2026-12-26 99:00'),
    peace('https://other.test/gicp/news/1134/5.html','2026-12-26 10:00')]);
  assert.deepEqual(headlines('peace',await readPublisher(new Response(data)),now),[
    {url:'https://gp.qq.com/gicp/news/1134/18985095.html',published:Date.UTC(2026,11,26,2),title:'更新公告'}
  ]);
});

const indexLink=id=>'<a href="https://pvp.qq.com/web201706/newsdetail.shtml?tid='+id+'">公告</a>';
const index='<h2>热门</h2><ul>'+indexLink(813864)+indexLink('12/../../../')+indexLink(813866).replace('pvp.qq.com','others.test')+
  '<!--'+indexLink(777777)+'--></ul><h2>公告</h2><ul>'+indexLink(813864)+indexLink(813965)+'</ul>';
const detail=(date,title)=>'<article><h1>\n'+title+'\n</h1><p>发布时间：<time>\n'+date+'\n</time><div>body</div></article>';
test('Honor of Kings reads the article dates and stops on refusal',async()=>{
  const now=Date.UTC(2026,11,18,12);
  const urls=['https://pvp.qq.com/gicp/news/651/813864.html','https://pvp.qq.com/gicp/news/651/813965.html'];
  assert.deepEqual(honorArticles(index),urls);
  assert.equal(honorArticles('<h2>热门</h2><ul>'+Array.from({length:30},(_,i)=>indexLink(810000+i)).join('')+'</ul>').length,5);
  const {DB}=bindings();
  const calls=[];
  const response=(url,options)=>{
    calls.push(url);
    assert.equal(options.redirect,'manual');
    assert.equal(new Headers(options.headers).get('cookie'),null);
    if(url===publishers.honor.feed)return new Response(index);
    if(url===urls[0])return new Response(detail('2026-12-16','12月17日版本更新公告'));
    return new Response(detail('2026-12-18','最新公告'));
  };
  await refreshNews(DB,'honor',now,response);
  assert.deepEqual(calls,[publishers.honor.feed,...urls]);
  const row=()=>DB.db.prepare('SELECT * FROM news_cache WHERE game=?').get(newsCacheKey('honor'));
  const first=row().items;
  assert.deepEqual(JSON.parse(first),[
    {url:urls[1],title:'最新公告',published:Date.UTC(2026,11,18)},
    {url:urls[0],title:'12月17日版本更新公告',published:Date.UTC(2026,11,16)}
  ]);
  const stopped=[];
  await refreshNews(DB,'honor',now+3*hour,url=>{
    stopped.push(url);
    return url===publishers.honor.feed?new Response(index):new Response(null,{status:429,headers:{'Retry-After':'7200'}});
  });
  assert.deepEqual(stopped,[publishers.honor.feed,urls[0]]);
  assert.equal(row().outcome,'http_429');
  assert.equal(row().retry,now+5*hour);
  assert.equal(row().items,first);
  assert.equal(row().refreshed,now);
});

test('a stale regional index rechecks newer official documents and drops removed articles',async()=>{
  const {DB}=bindings(),t=Date.UTC(2027,1,26,12);
  const url=id=>'https://pvp.qq.com/gicp/news/651/'+id+'.html';
  const previous=[830009,830008,830007,830006,830005].map((id,i)=>({url:url(id),published:t-(i+1)*24*hour,title:'旧标题'}));
  const rows=[{published:t+1,url:url(123456)},{published:t-1,url:'https://example.org/gicp/news/651/813962.html'},
    {published:t-1,url:url('135432')+'?external=1'},...previous];
  assert.deepEqual(newerHonorArticles([url(830009)],[{published:t-7*24*hour}],rows,t),[url(830008),url(830007),url(830006)]);
  DB.db.prepare('INSERT INTO news_cache(game,items,refreshed) VALUES(?,?,?)').run(newsCacheKey('honor'),JSON.stringify(previous),t-4*hour);
  const calls=[];
  await refreshNews(DB,'honor',t,(link,opts)=>{
    calls.push(link);
    assert.equal(opts.redirect,'manual');
    if(link===publishers.honor.feed)return new Response(index);
    if(link===url(830009))return new Response(detail('2027-02-25','已重新核验'));
    if(link===url(830008))return new Response(null,{status:410});
    if(link===url(830007))return new Response(null,{status:404});
    return new Response(detail('2027-02-08','索引中的旧公告'));
  });
  assert.deepEqual(calls,[publishers.honor.feed,...honorArticles(index),url(830009),url(830008),url(830007)]);
  const saved=DB.db.prepare('SELECT * FROM news_cache WHERE game=?').get(newsCacheKey('honor'));
  assert.equal(saved.outcome,'ok');
  assert.deepEqual(JSON.parse(saved.items).map(a=>a.title),['已重新核验','索引中的旧公告','索引中的旧公告']);
});
