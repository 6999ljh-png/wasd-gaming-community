import assert from 'node:assert/strict';
import app from '../worker/app.mjs';

const root='https://wasd.example.test';
const uuid=()=>crypto.randomUUID();
function visitor(env, extra={}) {
  let cookie='';
  return {
    async ask(path, data, expected=200, method=data?'POST':'GET', headers={}) {
      const response=await app.fetch(new Request(root+'/api/1'+path,{
        method, headers:{Origin:root,'Content-Type':'application/json',cookie,...extra,...headers},
        body:data ? JSON.stringify(data):undefined,
      }),env);
      if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
      const json=await response.json();
      assert.equal(response.status,expected,method+' '+path+' got '+response.status+' '+JSON.stringify(json.error));
      return json;
    },
    cookie:()=>cookie,
    async signup(name) {
      this.login={email:'test-'+uuid()+'@example.test',password:uuid()};
      this.id=(await this.ask('/session/signup',{name,...this.login})).id;
      return this;
    }
  };
}

export {root,uuid,visitor};
