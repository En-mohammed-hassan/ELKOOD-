// Isolated regression tests: no database, network, real secrets, or patient data.
// Run: node --test scripts/mobile-auth.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, dependencies, extra = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const code = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const context = {exports:{},TextEncoder,Buffer,Date,console,...extra,require(name){if(name in dependencies)return dependencies[name];throw new Error('Unmocked dependency: '+name);}};
  vm.runInNewContext(code, context, {filename:file}); return context.exports;
}
const staff={sub:'staff-test',role:'ADMIN',phone:'0000000000'};
function session(authorization,cookie='cookie-valid') {
  return load('lib/auth/session.ts', {
    'next/headers':{headers:async()=>new Headers(authorization===undefined?{}:{authorization}),cookies:async()=>({get:()=>cookie?{value:cookie}:undefined})},
    './constants':{SESSION_COOKIE:'session'},
    './jwt':{verifySessionToken:async token=>token==='cookie-valid'?{...staff,sub:'cookie'}:token==='bearer-valid'?staff:null},
  });
}
test('browser cookie sessions remain supported',async()=>assert.equal((await session(undefined).getSession()).sub,'cookie'));
test('native bearer sessions take precedence',async()=>assert.equal((await session('Bearer bearer-valid').getSession()).sub,'staff-test'));
test('invalid explicit authorization never falls back to cookie',async()=>{for(const header of ['Bearer expired','Basic foo','Bearer','Bearer a b',''])assert.equal(await session(header).getSession(),null);});
test('no credentials cannot access staff APIs',async()=>{const s=session(undefined,null);assert.equal(await s.getSession(),null);await assert.rejects(s.requireStaffSession(),/Unauthorized/);});
test('patient cannot access staff helper',async()=>{const s=load('lib/auth/session.ts',{'next/headers':{headers:async()=>new Headers({authorization:'Bearer patient'}),cookies:async()=>({get:()=>undefined})},'./constants':{SESSION_COOKIE:'session'},'./jwt':{verifySessionToken:async()=>({...staff,role:'PATIENT'})}});await assert.rejects(s.requireStaffSession(),/Unauthorized/);});
test('statistics unlock is bound to its staff account and issuer',async()=>{
  const jose=await import('jose'); const constants={STATS_JWT_ISSUER:'test-stats',STATS_UNLOCK_MAX_AGE_SEC:300};
  const s=load('lib/auth/stats-unlock.ts',{'node:crypto':require('node:crypto'),jose,'./stats-constants':constants},{process:{env:{AUTH_SECRET:'isolated-test-only-secret-32-characters',ADMIN_STATS_PASSWORD:'test-password'}}});
  const token=await s.signStatsUnlockToken('staff-one');
  assert.equal(await s.verifyStatsUnlockToken(token,'staff-one'),true);
  assert.equal(await s.verifyStatsUnlockToken(token,'staff-two'),false);
  assert.equal(await s.verifyStatsUnlockToken(token+'tampered','staff-one'),false);
  assert.equal(s.verifyStatsPassword('test-password'),true);assert.equal(s.verifyStatsPassword('wrong-password'),false);
});
test('mobile statistics never falls back to a browser unlock cookie',async()=>{
  const checks=[];
  const s=load('lib/api/require-stats-unlock.ts',{
    'next/headers':{headers:async()=>new Headers({authorization:'Bearer session'}),cookies:async()=>({get:()=>({value:'browser-token'})})},
    'next/server':{NextResponse:{json:(body,options)=>({body,...options})}},
    '@/lib/auth/session':{getSession:async()=>staff},
    '@/lib/auth/stats-unlock':{STATS_UNLOCK_COOKIE:'stats',verifyStatsUnlockToken:async(...args)=>{checks.push(args);return true;}},
  });
  assert.equal(await s.isStatsUnlocked(),false);assert.equal(checks.length,0);
});
function otpRoute(valid=true){
  const fakeUser={id:'staff-test',phone:'0000000000',name:'Test account',role:'ADMIN',patientProfileId:null};
  return load('app/api/auth/otp/verify/route.ts',{
    '@prisma/client':{UserRole:{ADMIN:'ADMIN',PATIENT:'PATIENT'}},
    'next/server':{NextResponse:{json:(body,options)=>({body,...options,headers:new Headers(),cookies:{set(){}}})}},
    zod:require('zod'),
    '@/lib/auth/cookie-options':{sessionCookieOptions:()=>({httpOnly:true})},
    '@/lib/auth/constants':{SESSION_COOKIE:'session'},
    '@/lib/auth/jwt':{signSessionToken:async()=> 'test-only-token'},
    '@/lib/phone':{buildProfilePhoneCandidates:()=>['0000000000']},
    '@/lib/server/admin-phones':{ensureSeededAdminPhones:async()=>{},findAdminPhoneExact:async()=>({phone:'0000000000'})},
    '@/lib/server/db':{prisma:{otpCode:{findFirst:async()=>valid?{phone:'0000000000',expiresAt:new Date(Date.now()+60000)}:null,deleteMany:async()=>{}},patientProfile:{findFirst:async()=>null},user:{findFirst:async()=>fakeUser}}},
  });
}
test('verified native OTP returns a non-cacheable access token',async()=>{const res=await otpRoute().POST(new Request('https://test.invalid/api/auth/otp/verify',{method:'POST',headers:{'x-client-type':'mobile'},body:JSON.stringify({phone:'0000000000',code:'123456'})}));assert.equal(res.body.accessToken,'test-only-token');assert.equal(res.headers.get('cache-control'),'no-store');});
test('browser OTP response does not expose the session token',async()=>{const res=await otpRoute().POST(new Request('https://test.invalid',{method:'POST',body:JSON.stringify({phone:'0000000000',code:'123456'})}));assert.equal(res.body.accessToken,undefined);assert.equal(res.body.ok,true);});
test('invalid native OTP cannot receive an access token',async()=>{const res=await otpRoute(false).POST(new Request('https://test.invalid',{method:'POST',headers:{'x-client-type':'mobile'},body:JSON.stringify({phone:'0000000000',code:'123456'})}));assert.equal(res.status,401);assert.equal(res.body.accessToken,undefined);});

test('mobile compatibility check is read-only and non-cacheable without revealing credentials', async()=>{
  for (const user of [null, staff]) {
    const route=load('app/api/auth/me/route.ts',{
      'next/server':{NextResponse:{json:(body,options)=>({body,...options})}},
      '@/lib/auth/session':{getSession:async()=>user},
    });
    const res=await route.GET();
    assert.equal(res.body.mobileAuthVersion,1);
    assert.equal(res.headers['Cache-Control'],'no-store');
    assert.equal(res.body.accessToken,undefined);
    assert.equal(res.body.user?.role ?? null,user?.role ?? null);
  }
});
