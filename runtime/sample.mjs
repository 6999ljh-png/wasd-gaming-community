import { repository } from './postgres.mjs';

const people = [
  ['晴空', '夜猫子一枚，主玩无畏契约，周末也打大乱斗。', ['valorant','lol','csgo']],
  ['栗子不加糖', '路过就一起打两局，打得开心最重要。', ['valorant','overwatch']],
  ['月白', '记录旅途的每一个瞬间。', ['genshin','minecraft']],
  ['晚睡协会会长', '只打快乐局。', ['lol','dota2']],
  ['Kaze', '打磨每个细节。', ['valorant','csgo']],
  ['辣椒汽水', '打野玩家，常驻峡谷。', ['lol','apex']],
  ['行星漫游者', '在方块世界里造一座城。', ['minecraft']],
  ['小满', '副坦和辅助都可以。', ['overwatch','apex']],
  ['Foxbyte', '喜欢研究道具和地图。', ['csgo','dota2']],
];

export const sampleId = i => 'aba00000-5acd-4000-8000-' + String(i + 1).padStart(12,'0');
const minutesAgo = n => new Date(Date.now() - n * 60000).toISOString();

export async function seedExample(db) {
  if ((await db.query('select 1 from wasd_accounts limit 1')).rows.length) return;
  await db.transaction(async tx => {
    const kv = repository(tx);
    for (const [i,[name,bio,gamePreferences]] of people.entries()) {
      const id = sampleId(i);
      const email = 'player' + i + '@example.test';
      await tx.query('insert into wasd_accounts(id, email, name, sample) values($1,$2,$3,true)', [id,email,name]);
      const level = [8,11,14,7,18,16,9,5,12][i];
      const stats = { postsCount: level + 3, commentsCount: level * 7, gamesCount: gamePreferences.length, likesReceived: level * 23 + i };
      await kv.set('user:' + id, { id, name, bio, email, avatar: 'wasd:' + i, level, experience: level ** 2 * 100 + 340,
        gamePreferences, stats, createdAt: minutesAgo(43200 + i * 5000) });
      for (const pref of gamePreferences) {
        const gameId = ({ csgo: 'cs2', overwatch: 'ow2' })[pref] || pref;
        await kv.set('usergame:' + id + ':' + gameId, { gameId, userId: id, gameName: gameId,
          status: 'playing', playTime: 12 + 3 * level, addedAt: minutesAgo(2400) });
      }
    }
    for (const i of [2,3,5,6]) {
      const a = sampleId(0), b = sampleId(i);
      for (const [userId,friendId] of [[a,b],[b,a]]) {
        await kv.set('friendship:' + userId + ':' + friendId, { userId, friendId, status:'active', createdAt: minutesAgo(2880) });
      }
    }

    const posts = [
      [4, 'valorant','guide','亚海悬城进攻怎么打？这三个细节帮你打开局面',
        '最近复盘了十几局亚海悬城，发现大多数进攻卡住的原因都在中路。分享一下我们固定队常用的三种处理思路。\n\n1. 开局留一个人听 B 大的动静，其他人先拿中路信息。\n2. 交出第一轮烟以后，等队友跟上再推进。\n3. 如果对面提前回防，留好断后的位置，转点时别单走。\n\n你们更喜欢从市场进 B，还是正面打 A？', ['地图攻略','战术复盘'],0,6,8],
      [2, 'genshin','highlight','沿着山脊走到日落，终于找到了这片金色的树海',
        '这周没赶任务，只是和朋友沿着山脊慢慢走。傍晚的光照进树叶时，我们不约而同停下来了。你们还有哪些私藏的拍照点？', ['风景摄影','探索'],1,15,7],
      [3, 'lol','team','今晚九点大乱斗，差两位快乐队友',
        '有前排也有辅助，输赢随缘。欢迎回归的老朋友和新手，评论区留个位置，九点拉人。', ['找搭子','欢乐局'],null,23,6],
      [5, 'lol','guide','打野视角复盘，先拿龙还是先清线？',
        '第一条龙刷新前，先看中下两路有没有线权。队友被压在塔下时，贸然开龙反而让全队被动。再看对方打野上一次出现在哪里，最后决定接不接团。', ['峡谷复盘','打野'],2,52,8],
      [8, 'cs2','discussion','热身十分钟，你会先练急停还是定位？',
        '我习惯先用五分钟练急停单点，然后打五分钟死斗。最近发现控制节奏比一味追求击杀数更有用。', ['枪法','训练'],null,74,4],
      [6, 'minecraft','team','海边小镇招募建筑师，来一起搭一座灯塔吧',
        '码头已经收工，下一步想用铜块和白石搭灯塔。红石、建筑和收集材料都需要人，欢迎带着你的设计来。', ['生存服','建筑'],null,103,3],
      [1, 'apex','discussion','决赛圈怎么沟通最有效？',
        '和队友试了几天，感觉先报方向，再报距离，最后告诉大家自己打算怎么走，会比连着喊残血友好多了。', ['报点','组队'],null,123,5],
      [7, 'ow2','team','想找一位周末一起练配合的辅助',
        '主玩重装，周末下午在线。想练进场节奏和撤退时机，打快速模式就好。', ['找搭子'],null,219,3],
      [0, 'dota2','discussion','你最喜欢哪一场绝地翻盘？',
        '周末和朋友一起看了几场经典比赛，印象最深的是最后一波买活守高地。欢迎分享你的回忆。', ['赛事','讨论'],3,580,6],
    ];
    const names = { valorant:'无畏契约', genshin:'原神', lol:'英雄联盟', cs2:'CS2', minecraft:'我的世界', apex:'Apex 英雄', ow2:'守望先锋 2', dota2:'Dota 2' };
    for (const [i,[author,game,type,title,content,tags,art,age,likes]] of posts.entries()) {
      const id = 'post:sample-' + i;
      const comments = [
        ['我们队现在会先控中路，拿到信息再决定去哪边。','希望下一期也能讲讲防守方的站位！','转点留人断后这一条真是太重要了。'],
        ['好喜欢这种金色的光。','下次试试雨后去山顶，能看到彩虹。'],
        ['给我留一个位置！','我九点刚好下班，可以一起。'],
        ['没线权的时候确实很难接团。'],
      ][i] || [];
      const likedBy = people.map((_,idx) => idx).filter(idx => idx !== author && idx !== 0).slice(0,likes).map(sampleId);
      await kv.set(id, { id, userId: sampleId(author), gameName:names[game], type, title, content, tags, art,
        likes: likedBy.length, likedBy, dislikes: 0, dislikedBy: [], comments:comments.length, views:138 + 21 * likes - i * 10,
        images:[],createdAt:minutesAgo(age) });
      for (const [j,text] of comments.entries()) {
        const key = 'comment:' + id + ':' + j;
        await kv.set(key, { id:key,postId:id,userId:sampleId((author+j+1)%9),content:text,likes:0,createdAt:minutesAgo(age-j-1) });
      }
    }
    await kv.set('bookmarks:' + sampleId(0), ['post:sample-1']);
    // Choose the next Saturday at 20:00 in China, at least a day ahead.
    const saturday = 1 + (12 - new Date().getUTCDay()) % 7;
    const firstEvent = saturday === 1 ? 8 : saturday;
    const scheduled = [
      ['周末峡谷水友赛', '英雄联盟', 'tournament', 10, firstEvent, [5, 2, 4, 8, 3, 7]],
      ['亚海悬城战术训练营', '无畏契约','practice', 8, firstEvent + 2, [4, 1, 8]],
      ['提瓦特拍照远足团', '原神','casual', 4, firstEvent + 4, [2, 6]],
    ];
    for (const [i,[title,game,type,maxParticipants,days,players]] of scheduled.entries()) {
      const start = new Date();
      start.setUTCDate(start.getUTCDate() + days);
      start.setUTCHours(12,0,0,0);
      const id = 'event:sample-' + i;
      await kv.set(id, { id, creatorId:sampleId(players[0]), title, description: [
        '十人分为两队，开赛前十五分钟到齐，双方队长抽签选边。报名后可从参与名单联系发起人。', '一起练习进攻路线、道具配合和转点时机，欢迎新手。', '沿着山顶去找最佳观景点，一起记录日落。'
      ][i], game,type,startDate:start.toISOString(), endDate:new Date(+start + 7200000).toISOString(), maxParticipants,
        participants:players.map(sampleId),status:'upcoming',createdAt:minutesAgo(120) });
    }
  });
}
