import {bindings} from './site-db.mjs';
import {protectedEnv} from './account-client.mjs';
import {migrate} from '../worker/managed-db.mjs';
import {migrations,planOf} from '../deploy/migrations.mjs';
import {recoveryPlan,unseal} from '../worker/vault.mjs';

const plan=planOf(await migrations());
export async function vaultFixture(){
  const store=new Map();
  const env={...protectedEnv(bindings({empty:true})),WASD_RELEASE:JSON.stringify({commit:'1'.repeat(40)}),WASD_ARCHIVE_KEY:'22'.repeat(32),
    VAULT:{
      put:async(name,bytes,{metadata,expirationTtl})=>store.set(name,{name,bytes:bytes.slice(),metadata,expirationTtl}),
      list:async()=>({list_complete:true,keys:[...store.values()]}),
      get:async name=>store.get(name)?.bytes.buffer
    },
    RECOVERY:{getByName:()=>({verify:async(key,data)=>{
      const {inserts,counts}=recoveryPlan(await unseal(env,key,data),plan);
      return {ok:true,rows:inserts.length,tables:Object.keys(counts).length};
    }})}
  };
  await migrate(env.DB,plan);
  return {env,store};
}
