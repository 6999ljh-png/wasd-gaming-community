import { body, first, hash, id, isId, member, rate, requireThat, rows, stmt } from './db.mjs';
import { signal } from './live.mjs';

const day=86400000;

// Narrow rules for high-risk public solicitations and threats. Game terminology
// alone (e.g. 击杀, 外挂 or 举报) never triggers a decision. Never scan messages.
export function classify(fields) {
  const flat=fields.join(' ').normalize('NFKC').toLowerCase().replace(/[^\p{Letter}\p{Number}]/gu,'');
  if(/(?:把|将|將|给我|給我|发送|發送|提供|私聊).{0,10}(?:短信|简讯|簡訊|邮箱|信箱|登录|登入|安全|手机|手機)?(?:验证码|驗證碼|动态码|動態碼|恢复码|復原碼)(?:发给我|給我|发我|傳給我|给客服|給客服|领奖|領獎|解封)|(?:发我|给我|傳給我|給我|私发|私發)(?:你的)?(?:短信|邮箱|信箱|手机|手機)?(?:验证码|驗證碼|恢复码|復原碼)|(?:sendme|dmme|shareyour)(?:your)?(?:logincode|verificationcode|recoverycode|password)/u.test(flat))return 'fraud';
  if(/(?:刷单|刷單|垫付|墊付|先转账|先轉帳|先交押金|缴纳保证金|繳納保證金).{0,14}(?:返利|返现|返現|返佣|任务|任務|兼职|兼職|解冻|解凍|领奖|領獎|返款)|(?:日赚|日賺|稳赚|穩賺|保本高利).{0,10}(?:加我|微信|加群|私聊|私信)/u.test(flat))return 'fraud';
  if(/(?:包过检测|包過檢測|永久不封号|永久不鎖號|出售外挂|出售外掛|透视自瞄|透視自瞄|出售黑号|出售黑號).{0,18}(?:加我|联系|聯絡|私聊|私信|微信|下单|下單|价格|價格|购买|購買|自助发卡|自助發卡)/u.test(flat))return 'spam';
  if(/(?:公布|曝光|公开|公開|人肉|开盒|開盒).{0,10}(?:家庭住址|身份证号|身分證號|手机号码|手機號碼|住址|真实姓名|真實姓名)|(?:你|他|她)(?:的)?(?:身份证号码|身分證號碼|家庭住址)是/u.test(flat))return 'privacy';
  if(/(?:去你家|到你家|线下|線下|上门|上門)(?:把你|找你|当面|當面)?(?:砍死|杀了|殺了|弄死|捅死|打死)(?:你|他|她|全家)?|(?:我会|我會|我要)(?:杀光|殺光|杀了|殺了)你全家|(?:kill|hurt)yourfamily/u.test(flat))return 'abuse';
  return null;
}

export function checkNickname(name) {
  requireThat(!classify([name]),406);
}

// A rule hit is private and has no social effects. Review a snapshot of
// intended public text only. No automatic publishing, deletion or punishment.
export async function publishChecked(c,kind,fields,commands,context='') {
  const reason=classify(fields),db=c.env.DB;
  if(!reason)return db.batch(commands);
  const uid=member(c),now=Date.now();
  const digest=await hash(JSON.stringify([uid,kind,context,fields]));
  const allowed=await first(db,`SELECT id FROM content_checks WHERE digest=? AND player=?
    AND decision='allow' AND expires>?`,digest,uid,now);
  if(!allowed) {
    await rate(db,'holds/'+uid,12,3600000);
    await db.batch([
      stmt(db,'DELETE FROM content_checks WHERE expires<=?',now),
      stmt(db,`INSERT OR IGNORE INTO content_checks(id,player,digest,kind,reason,evidence,created,expires)
        VALUES(?,?,?,?,?,?,?,?)`,id(),uid,digest,kind,reason,fields.filter(Boolean).join('\n'),now,now+7*day)
    ]);
    const row=await first(db,'SELECT decision FROM content_checks WHERE digest=?',digest);
    requireThat(false,row?.decision?406:422);
  }
  try {
    // The one-use authorization and the public write commit together. A
    // duplicate insert or expired approval aborts the whole batch.
    return (await db.batch([
      stmt(db,`INSERT INTO content_uses(approval) VALUES((SELECT id FROM content_checks
        WHERE id=? AND player=? AND digest=? AND expires>? AND decision='allow'))`,allowed.id,uid,digest,now),
      stmt(db,"UPDATE content_checks SET decision='used' WHERE id=?",allowed.id),
      ...commands
    ])).slice(2);
  }catch(error){
    requireThat(!/constraint failed: content_uses\.approval/i.test(error.message),409);
    throw error;
  }
}

export const pendingChecks=(db,now)=>stmt(db,`SELECT h.id,h.kind,h.reason,h.evidence,h.created,h.player AS subject,p.name,(SELECT number FROM wasd_numbers WHERE player=p.id) AS wasdNumber
  FROM content_checks h JOIN players p ON p.id=h.player WHERE h.reviewed IS NULL AND h.expires>?
  ORDER BY h.created,h.id LIMIT 40`,now);

export function mountChecks(app,unlocked) {
  app.get('/content-checks',async c=>c.json({checks:await rows(c.env.DB,`SELECT id,kind,reason,decision,created,expires
    FROM content_checks WHERE player=? AND expires>? ORDER BY created DESC LIMIT 40`,member(c),Date.now())}));
  app.post('/admin/content-checks',async c=>{
    const db=c.env.DB,uid=member(c),{id:key,decision}=await body(c),now=Date.now();
    requireThat(isId(key)&&['allow','reject'].includes(decision));
    const [update]=await db.batch([
      stmt(db,`UPDATE content_checks SET decision=?,reviewed=?,evidence=''
        WHERE id=? AND player<>? AND reviewed IS NULL AND expires>? AND EXISTS(${unlocked}) RETURNING player`,
        decision,now,key,uid,now,c.get('token'),uid,now,now),
      stmt(db,`INSERT INTO moderation_actions(id,moderator,subject,action,reason,created)
        SELECT ?,?,player,?,reason,? FROM content_checks WHERE id=? AND changes()>0`,
        id(),uid,'content-'+decision,now,key)
    ]);
    const author=update.results[0]?.player;
    requireThat(author,409);
    signal(c,'account',author);
    return c.json({success:true});
  });
}
