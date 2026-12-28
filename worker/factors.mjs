import { body, first, id, member, rate, requireThat, run, stmt } from './db.mjs';
import { authenticator, checkFactor, checkStep, factorReady, recoverySet } from './factor-proof.mjs';
import { accountBatch, passwordProof } from './sessions.mjs';
import { device, event } from './security-events.mjs';
import { signal } from './live.mjs';

async function prepare(c) {
  const uid=member(c),db=c.env.DB,session=c.get('token'),input=await body(c);
  requireThat(factorReady(c.env),503);
  requireThat(!await first(db,'SELECT 1 FROM factors WHERE player=?',uid),409);
  const encoded=await passwordProof(c,input.password,'factor-add');
  const version=id(),now=Date.now(),expires=now+600000;
  const {sealed,manual,uri}=await authenticator(c.env,uid,version);
  const {digests,codes}=await recoverySet(version);
  const [,write]=await accountBatch(db,[
    stmt(db,'DELETE FROM factor_setups WHERE expires<=? OR session=?',now,session),
    stmt(db,`INSERT INTO factor_setups(session,version,sealed,digests,expires)
      SELECT s.token_hash,?,?,?,? FROM sessions s JOIN players p ON p.id=s.player
      WHERE s.token_hash=? AND s.player=? AND s.expires>? AND p.password_hash=?
        AND NOT EXISTS(SELECT 1 FROM factors WHERE player=?) RETURNING version`,
      version,sealed,digests,expires,session,uid,now,encoded,uid)
  ]);
  requireThat(write.results.length,409);
  // Display once, before activation. The Worker stores only a sealed secret and
  // recovery digests. No QR service, external destination or URL query is used.
  return c.json({manual,uri,codes,expires,version});
}

function changed(c,uid) {
  const db=c.env.DB;
  return [
    stmt(db,'UPDATE players SET credentials_changed=? WHERE id=?',Date.now(),uid),
    stmt(db,'DELETE FROM factor_setups WHERE session IN (SELECT token_hash FROM sessions WHERE player=?)',uid),
    stmt(db,'DELETE FROM sessions WHERE player=? AND token_hash<>?',uid,c.get('token')),
    stmt(db,'DELETE FROM moderation_sessions WHERE session=?',c.get('token')),
  ];
}

async function enable(c) {
  const uid=member(c),db=c.env.DB,session=c.get('token');
  const {code,version,saved}=await body(c);
  requireThat(saved===true&&typeof version==='string');
  await rate(db,'factor-setup/'+uid,8,300000);
  const setup=await first(db,`SELECT version,sealed FROM factor_setups
    WHERE session=? AND version=? AND expires>?`,session,version,Date.now());
  requireThat(setup,410);
  const step=await checkStep(c.env,uid,setup,code);
  const now=Date.now();
  await accountBatch(db,[
    stmt(db,`INSERT INTO factors(player,version,sealed,last_step,enabled) VALUES (
      (SELECT s.player FROM sessions s JOIN factor_setups f ON f.session=s.token_hash
        WHERE f.version=? AND s.token_hash=? AND s.player=? AND s.expires>? AND f.expires>?),
      ?,?,?,?)`,version,session,uid,now,now,version,setup.sealed,step,now),
    stmt(db,`INSERT INTO recovery_codes(version,digest)
      SELECT version,value FROM factor_setups f,json_each(f.digests) WHERE f.version=?`,version),
    ...changed(c,uid),event(c,uid,'enabled')
  ]);
  signal(c,'account',uid);
  return c.json({success:true});
}

async function manage(c,disable) {
  const db=c.env.DB,uid=member(c),{code,password}=await body(c);
  const encoded=await passwordProof(c,password,disable?'factor-remove':'factor-codes');
  const proof=await checkFactor(c,uid,code);
  requireThat(proof,409);
  const {version}=proof;
  const replacement=disable?null:await recoverySet(version);
  const now=Date.now();
  await accountBatch(db,[
    // Bind the change to the original factor, a fresh owner proof and an active
    // session. A stale request aborts here without invalidating any other code.
    stmt(db,`INSERT INTO security_events(id,player,kind,device,created)
      VALUES(?,(SELECT p.id FROM players p JOIN factors f ON f.player=p.id JOIN sessions s ON s.player=p.id
        WHERE p.id=? AND p.password_hash=? AND f.version=? AND s.token_hash=? AND s.expires>?),
        ?,?,?)`,id(),uid,encoded,version,c.get('token'),now,disable?'disabled':'codes',device(c.req.header('user-agent')),now),
    ...(disable?[stmt(db,'DELETE FROM factors WHERE version=?',version),...changed(c,uid)]:[
      stmt(db,'DELETE FROM recovery_codes WHERE version=?',version),
      stmt(db,'INSERT INTO recovery_codes(version,digest) SELECT ?,value FROM json_each(?)',version,replacement.digests)
    ])
  ]);
  signal(c,'account',uid);
  return c.json(disable?{success:true}:{codes:replacement.codes});
}

export function mountFactors(app) {
  app.post('/security/factor/setup',prepare);
  app.post('/security/factor/enable',enable);
  app.post('/security/factor/cancel',async c=>{
    member(c);
    await run(c.env.DB,'DELETE FROM factor_setups WHERE session=?',c.get('token'));
    return c.json({success:true});
  });
  app.post('/security/factor/disable',c=>manage(c,true));
  app.post('/security/factor/codes',c=>manage(c,false));
}
