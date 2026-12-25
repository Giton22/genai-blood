// Agent replies without content: does the next request, and the step, still have an assistant message?
import * as ai from 'ai';
import {z} from 'zod';
import {fixtureModel,ids} from './provider-http.mjs';

const row = value => 'data: '+JSON.stringify(value)+'\n\n', event = value => 'event: '+value.type+'\n'+row(value);
const chat = (content,call) => ({id:'r',created:1,model:'test',choices:[{index:0,message:{role:'assistant',content,...(call ? {tool_calls:[{id:'c1',type:'function',function:{name:'work',arguments:'{}'}}]} : {})},finish_reason:call ? 'tool_calls' : 'stop'}],usage:{prompt_tokens:3,completion_tokens:2,total_tokens:5}});
const claude = (...content) => ({type:'message',id:'m',model:'c',role:'assistant',content,stop_reason:content.at(-1)?.type === 'tool_use' ? 'tool_use' : 'end_turn',stop_sequence:null,usage:{input_tokens:3,output_tokens:2}});
const gemini = (...parts) => ({responseId:'g',modelVersion:'v',candidates:[{content:{role:'model',parts},finishReason:'STOP'}],usageMetadata:{promptTokenCount:3,candidatesTokenCount:2,totalTokenCount:5}});
const responses = (...output) => ({id:'r',created_at:1,model:'m',output,usage:{input_tokens:3,output_tokens:2}});
const said = text => ({type:'message',id:'ms_1',role:'assistant',content:text === null ? [] : [{type:'output_text',text,annotations:[]}]});
const use = {type:'tool_use',id:'c1',name:'work',input:{}}, act = {type:'function_call',id:'fc_1',call_id:'c1',name:'work',arguments:'{}',status:'completed'};
const replies = {
  chat:{call:chat(null,true),last:chat('ok'),empty:[chat(''),chat(null)]},compatible:{call:chat(null,true),last:chat('ok'),empty:[chat(''),chat(null)]},
  anthropic:{call:claude(use),last:claude({type:'text',text:'ok'}),empty:[claude(),claude({type:'text',text:''}),claude({type:'thinking',thinking:'',signature:'s'})]},
  gemini:{call:gemini({functionCall:{id:'c1',name:'work',args:{}}}),last:gemini({text:'ok'}),empty:[gemini({text:''}),gemini(),gemini({text:'',thoughtSignature:'c2ln'})]},
  responses:{call:responses(act),last:responses(said('ok')),empty:[responses(),responses(said('')),responses(said(null)),responses({type:'reasoning',id:'rs_1',summary:[],encrypted_content:null})]},
};
// The same reply as a stream.
function streamed(provider,reply) {
  if (provider === 'gemini') return row(reply);
  if (provider === 'anthropic') return [{type:'message_start',message:{...reply,content:[],stop_reason:null}},...reply.content.flatMap((block,index)=>[{type:'content_block_start',index,content_block:block.type === 'text' ? {...block,text:''} : block.type === 'thinking' ? {...block,signature:''} : block},
    ...(block.type === 'text' ? [{type:'content_block_delta',index,delta:{type:'text_delta',text:block.text}}] : block.type === 'thinking' ? [{type:'content_block_delta',index,delta:{type:'signature_delta',signature:block.signature}}] : [{type:'content_block_delta',index,delta:{type:'input_json_delta',partial_json:'{}'}}]),{type:'content_block_stop',index}]),
    {type:'message_delta',delta:{stop_reason:reply.stop_reason,stop_sequence:null},usage:{output_tokens:2}},{type:'message_stop'}].map(event).join('');
  if (provider === 'responses') return [{type:'response.created',response:{id:'r',created_at:1,model:'m',service_tier:null}},...reply.output.flatMap((item,output_index)=>[{type:'response.output_item.added',output_index,item:item.type === 'function_call' ? {...item,arguments:''} : item.type === 'message' ? {...item,content:[]} : item},
    ...(item.type === 'function_call' ? [{type:'response.function_call_arguments.delta',item_id:item.id,output_index,delta:item.arguments}] : item.content?.length ? [{type:'response.output_text.delta',item_id:item.id,output_index,content_index:0,delta:item.content[0].text}] : []),{type:'response.output_item.done',output_index,item}]),
    {type:'response.completed',response:{id:'r',usage:reply.usage}}].map(row).join('');
  const {choices:[{message,finish_reason}],usage,...head} = reply;
  const {role,...delta} = message;
  return row({...head,choices:[{index:0,delta:{role,...delta,...(delta.tool_calls ? {tool_calls:delta.tool_calls.map((call,index)=>({index,...call}))} : {})},finish_reason:null}]})+row({...head,choices:[{index:0,delta:{},finish_reason}]})+row({...head,choices:[],usage})+'data: [DONE]\n\n';
}

export async function testEmptyReplies(compareAsync) {
  const cases = [];
  for (const [provider,{call,last,empty}] of Object.entries(replies)) for (const stream of [true,false]) for (const reply of empty) for (const list of [[reply],[reply,last],[reply,reply,last],[call,reply,last],[last,reply,last],[call,reply]]) {
    cases.push({provider,stream,steering:list.length-1-(list[0] === call ? 1 : 0),replies:list.map(item=>stream ? streamed(provider,item) : JSON.stringify(item))});
  }
  await compareAsync('empty-replies',cases,async input=>{
    const bodies = [], steering = ai.experimental_createSteering();
    for (let at = 0; at < input.steering; at++) void steering.queue('More '+at,{id:'s'+at});
    const model = fixtureModel(input.provider,ids[input.provider],async (_,init)=>{
      bodies.push(JSON.parse(init.body));
      return new Response(input.replies[bodies.length-1],{headers:{'content-type':input.stream ? 'text/event-stream' : 'application/json'}});
    });
    const agent = new ai.ToolLoopAgent({model,maxRetries:0,onError(){},tools:{work:ai.tool({inputSchema:z.object({}),execute:async()=>'done'})}});
    const result = await agent[input.stream ? 'stream' : 'generate']({prompt:'Hi',experimental_steering:steering});
    if (input.stream) await result.consumeStream();
    const steps = await result.steps;
    // Any other prompt than the last one shows only in the request that follows.
    return {bodies,steps:steps.map(step=>({text:step.text,messages:step.response.messages}))};
  });
}
