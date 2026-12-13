import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
const [base, mode, file]=process.argv.slice(2);
const tab='synthetic_restart_tab';
const delay=()=>new Promise(r=>setTimeout(r,2200));
let token;
async function api(method,path,body) {
  const r=await fetch(base+path,{method,headers:{'X-Requested-With':'XMLHttpRequest','Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
  assert.ok(r.ok,path+' returned '+r.status);
  return r.json();
}
const pulse=(seq,interacted)=>api('POST','/api/auth/heartbeat',{tab,seq,visible:true,interacted,continuous:true});
if(mode==='before'){
  const password=crypto.randomBytes(16).toString('hex');
  await api('POST','/api/auth/setup-admin',{username:'restart_lab',password,fullName:'مدير صناعي'});
  token=(await api('POST','/api/auth/login',{username:'restart_lab',password})).token;
  assert.ok(token);
  await pulse(1,true);await delay();await pulse(2,false);
  const before=await api('GET','/api/auth/activity');
  assert.ok(before.activeSeconds>=1&&before.activeSeconds<=4);
  fs.writeFileSync(file,JSON.stringify({token,before}),{mode:0o600});
  console.log('PASS restart: synthetic activity committed before stop');
}else{
  const {token:t,before}=JSON.parse(fs.readFileSync(file,'utf8'));token=t;
  assert.deepEqual((await api('GET','/api/auth/activity')).activeSeconds,before.activeSeconds);
  const first=(await pulse(3,true)).activity;
  assert.equal(first.activeSeconds,before.activeSeconds);
  await delay();
  const second=(await pulse(4,false)).activity;
  assert.ok(second.activeSeconds>=before.activeSeconds+1&&second.activeSeconds<=before.activeSeconds+4);
  assert.equal((await pulse(4,false)).activity.activeSeconds,second.activeSeconds);
  console.log('PASS restart: persisted duration preserved, first sample credits nothing, new interval measured once');
  console.log('2/2 passed');
}
