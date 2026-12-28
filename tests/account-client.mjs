import assert from 'node:assert/strict';
import { URI } from 'otpauth';
import app from '../worker/app.mjs';
import { site } from '../worker/release-format.mjs';

export const credentials={email:'security_player',name:'Play',password:'some good password'};
export const visitor=(env, device='Mozilla/5.0 (iPhone) Version/17 Mobile Safari/604')=>{
  const cookies=new Map();
  const ask=async(path,data,status=200,headers={},method=data?'POST':'GET')=>{
    const response=await app.fetch(new Request(site+'/api/1'+path,{
      headers:{'User-Agent':device,'Content-Type':'application/json',origin:site,
        cookie:[...cookies].map(([k,v])=>k+'='+v).join('; '),...headers},
      method,body:data?JSON.stringify(data):undefined
    }),env);
    for(const c of response.headers.getSetCookie()){
      const [key,value]=c.split(';')[0].split('=');
      if(value) cookies.set(key,value);
      else cookies.delete(key);
      for (const attr of ['Secure','HttpOnly','SameSite=Lax','Path=/']) assert(c.includes(attr));
    }
    assert.equal(response.status,status,path.split('?')[0]);
    if(status===303) {
      assert.equal(response.headers.get('Referrer-Policy'),'no-referrer');
      return response.headers.get('Location');
    }
    return response.json();
  };
  return {cookies,ask};
};


export const protectedEnv=env=>({...env,WASD_TOTP_KEY:'5f'.repeat(32)});
export async function enableFactor(client,password=credentials.password) {
  const setup=await client.ask('/security/factor/setup',{password});
  const authenticator=URI.parse(setup.uri),code=authenticator.generate();
  await client.ask('/security/factor/enable',{version:setup.version,code,saved:true});
  return {...setup,code,authenticator};
}
