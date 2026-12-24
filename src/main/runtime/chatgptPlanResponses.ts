import type { CompatibleMessage, CompatibleToolDefinition, CompatibleResponseMetadata, CompatibleToolCall } from '../openaiCompatible';
import { fetchModelResponse, ModelTransportError, type ModelRetryNotice } from './modelTransport';
export const CHATGPT_PLAN_PROVIDER = 'ChatGPT Plan';
const BASE = 'https://api.openai.com/v1';

export function buildPlanBody(model:string,messages:CompatibleMessage[],tools?:CompatibleToolDefinition[]) {
  const input:Record<string,unknown>[]=[];
  const instructions=messages.filter(m=>m.role==='system').map(m=>typeof m.content==='string'?m.content:'').filter(Boolean).join('\n\n');
  if(tools?.length) input.push({type:'additional_tools',role:'developer',tools:tools.map(t=>({type:'function',...t.function,strict:false}))});
  for(const m of messages){
    if(m.role==='system')continue;
    if(m.role==='tool'){input.push({type:'function_call_output',call_id:m.tool_call_id,output:typeof m.content==='string'?m.content:JSON.stringify(m.content??'')});continue;}
    if(typeof m.content==='string' && m.content)input.push({role:m.role,content:m.content});
    else if(Array.isArray(m.content)&&m.content.length)input.push({role:m.role,content:m.content.map(p=>p.type==='text'?{type:m.role==='assistant'?'output_text':'input_text',text:p.text}:{type:'input_image',image_url:p.image_url.url,detail:'auto'})});
    for(const call of m.tool_calls??[])input.push({type:'function_call',call_id:call.id,name:call.function.name,arguments:call.function.arguments});
  }
  return {model,input, ...(instructions?{instructions}:{}),store:false,stream:true};
}
export function parsePlanCatalog(payload:unknown) {
  const rows=(payload as {models?:unknown[]})?.models;
  if(!Array.isArray(rows))throw new Error('ChatGPT 未返回有效模型目录。');
  return [...new Map(rows.filter((row):row is {slug:string;display_name?:string;visibility:string}=>!!row&&typeof row==='object'&&(row as any).visibility==='list'&&typeof (row as any).slug==='string'&&!!(row as any).slug.trim()).map(row=>[row.slug,{slug:row.slug,label:row.display_name||row.slug}])).values()];
}
export async function planModels(ref:string){
  const { planAccessToken, planFetch } = await import('./chatgptPlanAuth');
  const response=await planFetch(BASE+'/models',{headers:{Authorization:'Bearer '+await planAccessToken(ref)},redirect:'error',signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw new Error('读取 ChatGPT 模型列表失败 (HTTP '+response.status+')，请检查授权和使用权限。');
  return parsePlanCatalog(await response.json());
}
type StreamOptions={onActivity?:()=>void;onContent?:(text:string)=>void;onProjectProgress?:(characters:number,publicContent?:string)=>void;signal?:AbortSignal;onRetry?:(notice:ModelRetryNotice)=>void};
export async function readPlanStream(response:Response,options:StreamOptions={}){
  if(!response.body)throw new Error('ChatGPT 未返回流式响应。');
  const reader=response.body.getReader(), decoder=new TextDecoder();
  let buffer='', content='', completed=false;
  const calls:CompatibleToolCall[]=[];let metadata:CompatibleResponseMetadata={};
  const handle=(line:string)=>{
    if(!line.startsWith('data:'))return;
    const raw=line.slice(5).trim();if(!raw||raw==='[DONE]')return;
    const event=JSON.parse(raw);
    if (typeof event.delta === 'string' && event.delta.length &&
        /^response\.(output_text|refusal|reasoning_text|reasoning_summary_text|function_call_arguments)\.delta$/.test(event.type)) {
      options.onActivity?.();
    }
    if((event.type==='response.output_text.delta'||event.type==='response.refusal.delta')&&typeof event.delta==='string'){content+=event.delta; options.onContent?.(event.delta);options.onProjectProgress?.(content.length,content);}
    if(event.type==='response.failed'||event.type==='response.incomplete'||event.type==='error')throw new Error('ChatGPT 生成未完成：'+String(event.response?.error?.code??event.code??event.type));
    if(event.type==='response.completed'){
      const result=event.response;
      if(!result || !Array.isArray(result.output))throw new Error('ChatGPT 返回了无效的完成事件。');
      const finalText:string[]=[];
      for(const item of result.output){
        if(item.type==='message')for(const part of item.content??[])if(part.type==='output_text'&&typeof part.text==='string') finalText.push(part.text);else if(part.type==='refusal'&&typeof part.refusal==='string')finalText.push(part.refusal);
        if(item.type==='function_call'){
          if(typeof item.call_id!=='string'||!item.call_id||typeof item.name!=='string'||typeof item.arguments!=='string'||calls.some(c=>c.id===item.call_id))throw new Error('ChatGPT 返回了无效的工具调用。');
          JSON.parse(item.arguments);
          calls.push({id:item.call_id,type:'function',function:{name:item.name,arguments:item.arguments}});
        }
      }
      if(!content && finalText.length){content=finalText.join('\n');options.onContent?.(content);}
      metadata={actualModel:result.model,actualProvider:'ChatGPT Plan',responseId:result.id,inputTokens:result.usage?.input_tokens,outputTokens:result.usage?.output_tokens,totalTokens:result.usage?.total_tokens,reasoningTokens:result.usage?.output_tokens_details?.reasoning_tokens};
      completed=true;
    }
  };
  try{
    while(!completed){const {done,value}=await reader.read(); buffer+=decoder.decode(value,{stream:!done});const lines=buffer.split(/\r?\n/);buffer=done?'':lines.pop()??'';for(const line of lines){handle(line);if(completed)break;}if(done)break;}
    if(!completed)throw new ModelTransportError('ChatGPT 流未完成，不执行不完整的工具调用。',false,'STREAM_DISCONNECTED');
    return {content,toolCalls:calls,finishReason:calls.length?'tool_calls':'stop',metadata};
  }finally{await reader.cancel().catch(()=>undefined);}
}
export async function invokeChatGPTPlan(ref:string,model:string,messages:CompatibleMessage[],tools:CompatibleToolDefinition[]|undefined,options:StreamOptions){
  const { planAccessToken, planFetch } = await import('./chatgptPlanAuth');
  const accessToken=await planAccessToken(ref);
  const response=await fetchModelResponse(BASE+'/responses',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+accessToken,'Content-Type':'application/json'},body:JSON.stringify(buildPlanBody(model,messages,tools)),signal:options.signal},options.onRetry,true,planFetch);
  if(!response.ok){const e=await response.json().catch(()=>({})) as {error?:{code?:string}};throw new Error('ChatGPT 订阅请求失败 (HTTP '+response.status+')'+(e.error?.code?' · '+e.error.code:'')+'。请检查 ChatGPT 授权和使用额度。');}
  return readPlanStream(response,options);
}
