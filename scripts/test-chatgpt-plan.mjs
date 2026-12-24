import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTsLoader } from './lib/load-typescript.mjs'
const load = createTsLoader({}, {TextDecoder})
const { buildPlanBody, parsePlanCatalog, readPlanStream } = load('src/main/runtime/chatgptPlanResponses.ts')
const json = x=>JSON.parse(JSON.stringify(x))
const SSE = events=>new Response(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''),{headers:{'Content-Type':'text/event-stream'}})
test('only nonempty model deltas renew the ChatGPT stream deadline', async () => {
  let activity = 0
  await readPlanStream(SSE([
    {type:'response.created'}, {type:'ping',delta:'keepalive'},
    {type:'response.output_text.delta',delta:''},
    {type:'response.reasoning_summary_text.delta',delta:'thinking'},
    {type:'response.function_call_arguments.delta',delta:'{}'},
    {type:'response.output_text.delta',delta:'answer'},
    {type:'response.completed',response:{output:[]}},
  ]), {onActivity: () => activity++})
  assert.equal(activity, 3)
})
test('ChatGPT Plan uses public Responses input and stateless streaming, retains tool history, omits unsupported parameters',()=>{
  const body=json(buildPlanBody('gpt-test',[{role:'system',content:'rules'},{role:'user',content:'hello'},{role:'assistant',tool_calls:[{id:'call1',type:'function',function:{name:'probe',arguments:'{}'}}]},{role:'tool',tool_call_id:'call1',content:'OK'}],[{type:'function',function:{name:'probe',description:'probe',parameters:{type:'object',properties:{}}}}]))
  assert.equal(body.store,false);assert.equal(body.stream,true);assert.equal(body.instructions,'rules')
  assert.equal(body.input[0].type,'additional_tools');assert.equal(body.input[0].tools[0].name,'probe')
  assert.equal(body.input[2].call_id,'call1');assert.equal(body.input[3].call_id,'call1');assert.equal(body.input[3].output,'OK')
  for(const k of ['messages','max_tokens','temperature','previous_response_id']) assert.ok(!(k in body))
})
test('Catalog filters unavailable and duplicate models, keeps server order and display names',()=>{
  assert.deepEqual(json(parsePlanCatalog({models:[{slug:'a',visibility:'list',display_name:'A'},{slug:'hidden',visibility:'hide'},{slug:'b',visibility:'list'},{slug:'a',visibility:'list',display_name:'A'}]})),[{slug:'a',label:'A'},{slug:'b',label:'b'}])
  assert.throws(()=>parsePlanCatalog({data:[]}),/模型目录/)
})
test('Completed response maps usage and stable function call ID; incomplete stream never exposes calls',async()=>{
  const final={type:'response.completed',response:{id:'response-1',model:'gpt-test',output:[{type:'message',content:[{type:'output_text',text:'hi'}]},{type:'function_call',call_id:'call-1',name:'probe',arguments:'{}'}],usage:{input_tokens:5,output_tokens:2,total_tokens:7}}}
  let chunks=''
  const output=await readPlanStream(SSE([{type:'response.output_text.delta',delta:'hi'},final]),{onContent:x=>{chunks+=x}})
  assert.equal(chunks,'hi');assert.equal(output.content,'hi');assert.equal(output.toolCalls[0].id,'call-1');assert.equal(output.finishReason,'tool_calls');assert.equal(output.metadata.totalTokens,7)
  await assert.rejects(readPlanStream(SSE([{type:'response.output_text.delta',delta:'partial'}])),/未完成/)
  await assert.rejects(readPlanStream(SSE([{type:'response.failed',response:{error:{code:'subscription_sharing_usage_limit_exceeded'}}}])),/usage_limit/)
})

for (const rejectedCodes of [0, 1, 2]) test(`OAuth loopback, signed identity and scoped grant with ${rejectedCodes} rejected codes`,async()=>{
  const attempts = []
  const {generateKeyPairSync,sign,createHash}=await import('node:crypto')
  const fs=await import('node:fs/promises'), os=await import('node:os'), path=await import('node:path')
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'sage-plan-auth-test-'))
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048})
  let nonce='',redirect='',refreshes=0,authRequests=0,revocations=0
  const clientId='oaiapp_fixture'
  const jwt=claims=>{const h=Buffer.from(JSON.stringify({alg:'RS256',kid:'fixture'})).toString('base64url'),p=Buffer.from(JSON.stringify(claims)).toString('base64url');return h+'.'+p+'.'+sign('RSA-SHA256',Buffer.from(h+'.'+p),privateKey).toString('base64url')}
  const mocks={electron:{app:{getPath:()=>root},safeStorage:{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from('protected:'+Buffer.from(s).toString('base64')),decryptString:b=>Buffer.from(b.toString().slice(10),'base64').toString()},shell:{openExternal:async uri=>{
    const u=new URL(uri);assert.equal(u.origin,'https://auth.openai.com');assert.equal(u.searchParams.get('client_id'), attempts.length ? clientId : 'dynamic_agent_client')
    assert.equal(u.searchParams.has('agent_name_hint'), !attempts.length)
    if (attempts.length) {
      assert.equal(u.searchParams.get('ext_agent_host_id'), attempts[0].get('ext_agent_host_id'))
      for (const key of ['nonce','state','code_challenge']) assert.notEqual(u.searchParams.get(key), attempts[0].get(key))
    }
    attempts.push(u.searchParams)
    nonce=u.searchParams.get('nonce');redirect=u.searchParams.get('redirect_uri');assert.equal(new URL(redirect).hostname,'127.0.0.1')
    const bad=new URL(redirect);bad.searchParams.set('state','wrong');assert.equal((await fetch(bad)).status,400)
    const callback=new URL(redirect);callback.searchParams.set('state',u.searchParams.get('state'));callback.searchParams.set('code','fixture-code-'+attempts.length);if(attempts.length===1)callback.searchParams.set('client_id',clientId);assert.equal((await fetch(callback)).status,200)
  }}}}
  const fakeFetch=async (url,init)=>{
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    const u=String(url)
    if(u.endsWith('/.well-known/openid-configuration'))return Response.json({issuer:'https://auth.openai.com',jwks_uri:'https://auth.openai.com/keys',revocation_endpoint:'https://auth.openai.com/revoke'})
    if(u.endsWith('/keys'))return Response.json({keys:[{...publicKey.export({format:'jwk'}),kid:'fixture',alg:'RS256'}]})
    if(u.endsWith('/revoke')){revocations++;assert.equal(init.body.get('token'),'fixture-refresh-2');return new Response(null,{status:200})}
    if(u.endsWith('/oauth/token')){
      const body=init.body
      assert.equal(body.get('client_id'),clientId);assert.equal(body.get('resource'),'https://api.openai.com/v1')
      if(body.get('grant_type')==='refresh_token'){refreshes++;assert.equal(body.get('refresh_token'),'fixture-refresh');return Response.json({access_token:'fixture-access-2',refresh_token:'fixture-refresh-2',expires_in:3600})}
      authRequests++;assert.equal(body.get('redirect_uri'),redirect);assert.equal(body.get('code'),'fixture-code-'+authRequests)
      assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),attempts.at(-1).get('code_challenge'))
      if (authRequests <= rejectedCodes) return Response.json({error:'invalid_grant'}, {status:400})
      return Response.json({id_token:jwt({iss:'https://auth.openai.com',aud:clientId,nonce,sub:'fixture-sub',email:'fixture@example.com',exp:Math.floor(Date.now()/1000)+3600}),access_token:'fixture-access',refresh_token:'fixture-refresh',scope:'openid chatgpt.tokens.use.direct offline_access',expires_in:30,token_type:'Bearer'})
    }throw new Error('Unknown test URL')
  }
  try{
    mocks.electron.net={fetch:fakeFetch}
    const auth=createTsLoader(mocks,{URLSearchParams})('src/main/runtime/chatgptPlanAuth.ts')
    if (rejectedCodes === 2) {
      await assert.rejects(auth.signInChatGPT(), /invalid_grant/)
      assert.equal(attempts.length, 2)
      assert.equal(authRequests, 2)
      assert.deepEqual(await fs.readdir(path.join(root,'chatgpt-plan')), ['host-id'])
      return
    }
    const info=await auth.signInChatGPT()
    assert.equal(authRequests,1+rejectedCodes);assert.match(info.ref,/^siwc:/);assert.equal(info.email,'fixture@example.com');assert.ok(!JSON.stringify(info).includes('fixture-access'))
    const [a,b]=await Promise.all([auth.planAccessToken(info.ref),auth.planAccessToken(info.ref)])
    assert.equal(a,'fixture-access-2');assert.equal(b,a);assert.equal(refreshes,1)
    assert.equal((await auth.signOutChatGPT(info.ref)).revoked,true);assert.equal(revocations,1)
    await assert.rejects(auth.planAccessToken(info.ref),/重新登录/)
  }finally{assert.ok(root.startsWith(path.join(os.tmpdir(),'sage-plan-auth-test-')));await fs.rm(root,{recursive:true,force:true})}
})
