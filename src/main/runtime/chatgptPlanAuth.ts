import { app, net, safeStorage, shell } from 'electron';
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

// Use Chromium's network stack for both authentication and model requests.
export function planFetch(url: string | URL, init: RequestInit) {
  return net.fetch(String(url), { ...init, credentials: 'omit', redirect: 'error' });
}

const AUTH = 'https://auth.openai.com';
export const PLAN_API = 'https://api.openai.com/v1';
const RESOURCE = PLAN_API;
const SCOPE = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
type Registration = { clientId: string; subject: string; email: string; idToken?: string; accessToken?: string; refreshToken?: string; expiresAt: number; scopes: string[] };
type TokenSet = { access_token?: string; refresh_token?: string; id_token?: string; token_type?: string; expires_in?: number; scope?: string };
const prefix = 'siwc:';
const random = () => randomBytes(32).toString('base64url');
const root = () => join(app.getPath('userData'), 'chatgpt-plan');
function validRef(ref: string) {
  if (!/^siwc:[0-9a-f-]{36}$/.test(ref)) throw new Error('请先通过 ChatGPT 登录授权。');
  return ref.slice(prefix.length);
}
function protectedStorage() {
  if (!safeStorage.isEncryptionAvailable() || safeStorage.getSelectedStorageBackend?.() === 'basic_text') throw new Error('系统凭据保护不可用，无法保存授权。');
}
async function atomic(path: string, data: string | Buffer) {
  const tmp = path + '.' + randomUUID() + '.tmp';
  await writeFile(tmp, data, { mode: 0o600 });
  await rename(tmp, path);
}
let hostPromise: Promise<string> | undefined;
function hostId() {
  return hostPromise ??= (async () => {
    await mkdir(root(), { recursive: true, mode: 0o700 });
    const path = join(root(), 'host-id');
    try { const id = await readFile(path, 'utf8'); if (!/^urn:uuid:[0-9a-f-]{36}$/.test(id)) throw new Error('ChatGPT 主机标识无效'); return id; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    const id = 'urn:uuid:' + randomUUID(); await atomic(path, id); return id;
  })().catch(e => { hostPromise = undefined; throw e; });
}
async function load(ref: string): Promise<Registration> {
  protectedStorage();
  try { return JSON.parse(safeStorage.decryptString(await readFile(join(root(), validRef(ref) + '.bin')))); }
  catch { throw new Error('ChatGPT 授权不可用，请重新登录。'); }
}
async function save(ref: string, value: Registration) {
  protectedStorage();
  await mkdir(root(), { recursive: true, mode: 0o700 });
  await atomic(join(root(), validRef(ref) + '.bin'), safeStorage.encryptString(JSON.stringify(value)));
}
class InvalidAuthorizationGrant extends Error {}

async function oauth(params: Record<string, string>): Promise<TokenSet> {
  const res = await planFetch(AUTH + '/api/accounts/oauth/token', { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params), signal: AbortSignal.timeout(25000) });
  if (!res.ok) {
    const data = await res.json().catch(() => ({})) as { error?: string };
    const code = typeof data.error === 'string' && /^[a-z_]+$/.test(data.error) ? data.error : '';
    if (params.grant_type === 'authorization_code' && code === 'invalid_grant') {
      throw new InvalidAuthorizationGrant('ChatGPT 拒绝了授权码（invalid_grant）。请关闭旧授权页，重新登录并只使用最新打开的页面。');
    }
    throw new Error('ChatGPT OAuth 请求失败 (HTTP ' + res.status + ')' + (code ? ': ' + code : ''));
  }
  return await res.json() as TokenSet;
}
async function validateIdentity(token: string, clientId: string, nonce: string) {
  const [h, p, s, extra] = token.split('.');
  if (!h || !p || !s || extra !== undefined) throw new Error('身份令牌格式无效。');
  const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('身份令牌签名算法不受支持。');
  const discovery = await planFetch(AUTH + '/.well-known/openid-configuration', {redirect:'error',signal:AbortSignal.timeout(15000)});
  if (!discovery.ok) throw new Error('无法读取 OpenAI 身份配置 (HTTP ' + discovery.status + ')，请检查网络后重新授权。');
  const metadata = await discovery.json() as {issuer: string; jwks_uri: string};
  const keyUrl = new URL(metadata.jwks_uri);
  if (metadata.issuer !== AUTH || keyUrl.origin !== AUTH || keyUrl.username || keyUrl.password) throw new Error('身份配置不受信任。');
  const keysResponse = await planFetch(keyUrl, {redirect:'error',signal:AbortSignal.timeout(15000)});
  if (!keysResponse.ok) throw new Error('无法读取 OpenAI 公钥 (HTTP ' + keysResponse.status + ')，请检查网络后重新授权。');
  const keys = await keysResponse.json() as {keys: Array<import("node:crypto").JsonWebKey & {kid?: string; alg?: string}>};
  const key = keys.keys.find(k => k.kid === header.kid && k.kty === 'RSA' && (!k.alg || k.alg === 'RS256'));
  if (!key || !verify('RSA-SHA256', Buffer.from(h + '.' + p), createPublicKey({key, format:'jwk'}), Buffer.from(s, 'base64url'))) throw new Error('身份令牌签名验证失败。');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== AUTH || !aud.includes(clientId) || (aud.length > 1 && claims.azp !== clientId) || claims.nonce !== nonce || typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now() || typeof claims.sub !== 'string' || !claims.sub) throw new Error('身份令牌校验失败。');
  return { subject: claims.sub as string, email: typeof claims.email === 'string' ? claims.email : '' };
}
function checkedTokens(tokens: TokenSet, previous?: Registration) {
  const scopes = (tokens.scope ?? previous?.scopes.join(' ') ?? '').split(/\s+/);
  if (!scopes.includes('chatgpt.tokens.use.direct')) throw new Error('未授权 ChatGPT 订阅额度，请重新登录并允许该权限。');
  if (!tokens.access_token || (tokens.token_type && tokens.token_type.toLowerCase() !== 'bearer') || !Number.isFinite(tokens.expires_in) || Number(tokens.expires_in) <= 0) throw new Error('OpenAI 未返回有效授权令牌。');
  return {accessToken:tokens.access_token,refreshToken:tokens.refresh_token ?? previous?.refreshToken,expiresAt:Date.now()+Number(tokens.expires_in)*1000,scopes};
}
async function requestAuthorization(host: string, clientId?: string, email?: string) {
  const state = random(), nonce = random(), verifier = random();
  const server = createServer();
  try {
    await new Promise<void>((resolve,reject)=>{ server.once('error',reject); server.listen(0,'127.0.0.1',resolve); });
    const redirect = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/auth/callback';
    const url = new URL(AUTH + '/api/accounts/authorize');
    for (const [k,v] of Object.entries({client_id:clientId ?? 'dynamic_agent_client', ...(clientId ? {} : {agent_name_hint:'Sage'}), ext_agent_host_id:host,response_type:'code',redirect_uri:redirect,scope:SCOPE,resource:RESOURCE,state,nonce,code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')})) url.searchParams.set(k,v);
    if (email) url.searchParams.set('login_hint', email);
    const result = await new Promise<{code:string; clientId:string}>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('登录授权超时，请重试。')),180000);
      server.on('request',(req,res)=>{
        const callback=new URL(req.url ?? '/',redirect);
        if (req.method !== 'GET' || callback.pathname !== '/auth/callback' || callback.searchParams.get('state') !== state) {res.writeHead(400).end('Invalid callback');return;}
        clearTimeout(timer);
        const code=callback.searchParams.get('code'), id=callback.searchParams.get('client_id') ?? clientId;
        if (callback.searchParams.has('error') || !code || !id || id==='dynamic_agent_client' || (clientId && id!==clientId)) {res.writeHead(400).end('Authorization not completed. Return to Sage.');reject(new Error('ChatGPT 授权未完成。'));return;}
        res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}).end('已收到网页回调。如再次打开授权页，请完成新页面的登录。请返回 Sage 查看连接结果，显示“ChatGPT 已授权”后再保存配置。');
        resolve({code,clientId:id});
      });
      shell.openExternal(url.toString()).catch(()=>{clearTimeout(timer);reject(new Error('无法打开 ChatGPT 授权页面。'));});
    });
    return { ...result, verifier, redirect, nonce };
  } finally {
    server.close();
  }
}

let signingIn = false;
export async function signInChatGPT(ref?: string) {
  if (signingIn) throw new Error('已有授权窗口，请先完成或等待超时。');
  signingIn = true;
  try {
    protectedStorage();
    const previous = ref ? await load(ref) : undefined;
    const host = await hostId();
    let clientId = previous?.clientId;
    let tokens: TokenSet;
    let nonce: string;
    for (let attempt = 0; ; attempt++) {
      const grant = await requestAuthorization(host, clientId, previous?.email);
      clientId = grant.clientId;
      nonce = grant.nonce;
      try {
        tokens = await oauth({
          grant_type: 'authorization_code', client_id: clientId, code: grant.code,
          code_verifier: grant.verifier, redirect_uri: grant.redirect, resource: RESOURCE,
        });
        break;
      } catch (error) {
        // Keep the issued registration, but never replay a rejected authorization code.
        if (!(error instanceof InvalidAuthorizationGrant) || attempt > 0) throw error;
      }
    }
    if (!tokens.id_token) throw new Error('未返回身份令牌。');
    const identity=await validateIdentity(tokens.id_token,clientId,nonce);
    if (previous && previous.subject!==identity.subject) throw new Error('登录账户与原授权账户不一致。请新建连接。');
    const credentials=checkedTokens(tokens);
    const id=ref ?? prefix+randomUUID();
    await save(id,{clientId,...identity,idToken:tokens.id_token,...credentials});
    return {ref:id,email:identity.email};
  } finally {signingIn=false;}
}
const refreshing=new Map<string,Promise<string>>();
export async function planAccessToken(ref: string):Promise<string> {
  const existing=refreshing.get(ref); if(existing) return existing;
  const pending=(async()=>{
    const current=await load(ref);
    if (!current.scopes.includes('chatgpt.tokens.use.direct') || !current.accessToken) throw new Error('请重新登录 ChatGPT。');
    if(current.expiresAt>Date.now()+60000) return current.accessToken;
    if(!current.refreshToken) throw new Error('ChatGPT 登录已过期，请重新授权。');
    let tokens:TokenSet;
    try {tokens=await oauth({grant_type:'refresh_token',client_id:current.clientId,refresh_token:current.refreshToken,resource:RESOURCE});}
    catch(e){if(/invalid_grant|invalid_refresh_token|refresh_token_expired|refresh_token_invalidated|refresh_token_reused/.test(String(e))){await save(ref,{clientId:current.clientId,subject:current.subject,email:current.email,expiresAt:0,scopes:[]});throw new Error('ChatGPT 授权已失效，请重新登录。');}throw e;}
    const next={...current,...checkedTokens(tokens,current)};
    await save(ref,next); return next.accessToken!;
  })();
  refreshing.set(ref,pending);
  try{return await pending;}finally{if(refreshing.get(ref)===pending)refreshing.delete(ref);}
}
export async function signOutChatGPT(ref:string) {
  await refreshing.get(ref)?.catch(()=>undefined);
  const current=await load(ref);
  let revoked=!current.refreshToken;
  if(current.refreshToken){
    try{
      const config=await planFetch(AUTH+'/.well-known/openid-configuration',{redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!config.ok)throw new Error('discovery');
      const {revocation_endpoint}=await config.json() as {revocation_endpoint:string};
      const url=new URL(revocation_endpoint);
      if(url.origin!==AUTH || url.username || url.password)throw new Error('endpoint');
      const response=await planFetch(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:current.refreshToken,token_type_hint:'refresh_token',client_id:current.clientId}),signal:AbortSignal.timeout(10000)});
      revoked=response.status===200;
    }catch{/* locally disconnect even if remote is unavailable */}
  }
  await save(ref,{clientId:current.clientId,subject:current.subject,email:current.email,expiresAt:0,scopes:[]});
  return {revoked};
}
