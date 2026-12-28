import { requireThat } from './db.mjs';
import { site } from './release-format.mjs';

// The public key identifies the WASD-only widget. The verification key is
// bound as a secret to each private application Worker, never to the browser.
export const widget='0x4AAAAAAHFKYX0O0xj2bJXe';
export const enabled=env=>env.WASD_TURNSTILE==='1'||!!env.TURNSTILE_SECRET;

export async function verifyHuman(c,token,action) {
  if(!enabled(c.env))return;
  const secret=c.env.TURNSTILE_SECRET;
  requireThat(typeof secret==='string'&&secret.length>0,503);
  requireThat(typeof token==='string'&&token.trim()&&token.length<=2048,428);
  const form=new URLSearchParams({secret,response:token});
  const ip=c.req.header('X-WASD-Client');
  if(ip&&ip!=='unknown')form.set('remoteip',ip);
  let proof;
  try {
    const r=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
      method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),body:form,
      headers:{'Content-Type':'application/x-www-form-urlencoded'}
    });
    if(!r.ok)throw Error('Unable to verify');
    proof=await r.json();
  } catch { requireThat(false,503); }
  requireThat(proof?.success===true&&proof.hostname===new URL(site).hostname&&proof.action===action,428);
}
