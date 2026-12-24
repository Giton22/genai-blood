import {generateText,streamText,tool} from 'ai';
import {z} from 'zod';
import {fixtureModel,ids} from './provider-http.mjs';
import {outputFixture} from './output.mjs';

const usage={input_tokens:1,output_tokens:1};
const chat={id:'r',created:1,model:'m',choices:[{index:0,message:{role:'assistant',content:'ok'},finish_reason:'length'}],
  usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}};
const replies={
  chat,compatible:chat,
  responses:{id:'r',created_at:1,model:'m',incomplete_details:{reason:'max_output_tokens'},usage,
    output:[{type:'message',role:'assistant',id:'m',content:[{type:'output_text',text:'',annotations:[]}]}]},
  anthropic:{id:'r',type:'message',role:'assistant',model:'m',content:[],stop_reason:'max_tokens',stop_sequence:null,usage},
  gemini:{candidates:[{content:{parts:[],role:'model'},finishReason:'MAX_TOKENS',index:0}]},
};

/** One request as the SDK sends it: URL, body, Claude betas and call warnings, or the error it throws first. */
export async function request(input){
  let sent;
  const model=fixtureModel(input.provider,input.id,async(url,init)=>{
    sent={url:String(url),body:JSON.parse(init.body),betas:new Headers(init.headers).get('anthropic-beta')??''};
    if(input.stream)return new Response('',{status:200,headers:{'content-type':'text/event-stream'}});
    return Response.json(replies[input.provider]);
  });
  const config={model,prompt:'Hi',maxRetries:0,...input.settings,instructions:input.instructions,
    providerOptions:input.providerOptions,output:input.output?outputFixture(input.output):undefined,toolChoice:input.toolChoice,
    tools:input.tools?{lookup:tool({inputSchema:z.object({city:z.string()}),strict:input.strict})}:undefined};
  try {
    if(!input.stream){
      const result=await generateText(config);
      return ['provider-options',{...sent,warnings:result.warnings??[]}];
    }
    let warnings=[],failure;
    const result=streamText({...config,onError({error}){failure=error}});
    for await(const part of result.fullStream)if(part.type==='start-step')warnings=part.warnings??[];
    if(!sent)throw failure;
    return ['provider-options',{...sent,warnings}];
  } catch(error) {
    if(sent)throw error;
    return ['provider-options',{error:error.name}];
  }
}

export async function compareRequests(compare,inputs){
  const items=inputs.flatMap(input=>[false,true].map(stream=>({id:ids[input.provider],...input,stream})));
  for(let i=0;i<items.length;i+=100)await compare('provider-options',items.slice(i,i+100),request);
}

export async function testProviderOptions(compare){
  const rows=[];
  for(const provider of Object.keys(ids)){
    rows.push({provider},{provider,tools:true},{provider,providerOptions:{}},{provider,providerOptions:{other:{a:1}}},
      {provider,settings:{reasoning:'provider-default'}},{provider,instructions:'Be brief',settings:{maxOutputTokens:50}});
  }
  await compareRequests(compare,rows);
}
