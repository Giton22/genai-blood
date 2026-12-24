import {generateText,streamText,tool,wrapLanguageModel} from 'ai';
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
  let sent,warnings=[];
  const model=wrapLanguageModel({model:fixtureModel(input.provider,input.id,async(url,init)=>{
    sent={url:String(url),body:JSON.parse(init.body),betas:new Headers(init.headers).get('anthropic-beta')??''};
    // The compatible adapter shows callers its body as text, so key order counts.
    if(input.provider==='compatible')sent.keys=Object.keys(sent.body);
    if(input.stream)return new Response('',{status:200,headers:{'content-type':'text/event-stream'}});
    return Response.json(replies[input.provider]);
  },input.compatible),middleware:{specificationVersion:'v4',
    async wrapGenerate({doGenerate}){const result=await doGenerate();warnings=result.warnings;return result},
    async wrapStream({doStream}){
      const {stream,...rest}=await doStream();
      return {...rest,stream:stream.pipeThrough(new TransformStream({transform(part,controller){
        if(part.type==='stream-start')warnings=part.warnings;
        controller.enqueue(part);
      }}))};
    }}});
  const config={model,...(input.messages?{messages:input.messages}:{prompt:'Hi'}),allowSystemInMessages:input.trusted,maxRetries:0,...input.settings,instructions:input.instructions,
    providerOptions:input.providerOptions,output:input.output?outputFixture(input.output):undefined,toolChoice:input.toolChoice,
    tools:input.tools?Object.fromEntries(Object.entries(input.tools===true?{lookup:undefined}:input.tools).map(([name,providerOptions])=>
      [name,providerOptions?.id?{type:'provider',isProviderExecuted:true,...providerOptions,inputSchema:z.object({})}:
        tool({inputSchema:z.object({city:z.string()}),strict:input.strict,providerOptions})])):undefined};
  let failure;
  try {
    if(!input.stream)await generateText(config);
    else await streamText({...config,onError({error}){failure??=error}}).consumeStream();
  } catch(error) {failure=error}
  // The replies are empty, so only a failure before the request counts.
  return ['provider-options',sent?{...sent,warnings}:{error:failure.name}];
}

export async function compareRequests(compare,inputs){
  const items=inputs.flatMap(input=>[false,true].map(stream=>({id:ids[input.provider],...input,stream})));
  for(let i=0;i<items.length;i+=100)await compare('provider-options',items.slice(i,i+100),request);
}

const answer={kind:'object',schema:{type:'object',properties:{city:{type:'string'}},required:['city'],additionalProperties:false}};
export async function testProviderOptions(compare){
  const rows=[];
  for(const provider of Object.keys(ids)){
    rows.push({provider},{provider,tools:true},{provider,providerOptions:{}},{provider,providerOptions:{other:{a:1}}},
      ...['required','none',{type:'tool',toolName:'gone'},{type:'tool',toolName:'web_search'}].flatMap(toolChoice=>[{},{tools:true},{output:answer},{tools:true,output:answer}].map(extra=>({provider,toolChoice,...extra}))),
      {provider,settings:{reasoning:'provider-default'}},{provider,instructions:'Be brief',settings:{maxOutputTokens:50}});
  }
  await compareRequests(compare,rows);
}

/** Messages without text are sent as they are. */
export async function testEmptyMessages(compare){
  const rows=[],text=text=>({type:'text',text}),image={type:'image',image:'aGk=',mediaType:'image/png'};
  const contents=['',' ',[],[text('')],[text(' ')],[text(''),text('a')],[text(' '),text('a'),text('')]];
  for(const provider of Object.keys(ids)){
    for(const content of [...contents,[image],[text(''),image],[text(' '),image,text(' ')]])for(const rest of [[],[{role:'assistant',content:'Hello'},{role:'user',content:'Hi'}]])
      rows.push({provider,messages:[{role:'user',content},...rest]});
    for(const content of contents)for(const rest of [[],[{role:'user',content:'Hi'}]])rows.push({provider,messages:[{role:'user',content:'Hi'},{role:'assistant',content},...rest]});
    for(const instructions of ['',' ',[{role:'system',content:''},{role:'system',content:'Two'}]])rows.push({provider,instructions});
  }
  await compareRequests(compare,rows);
}
