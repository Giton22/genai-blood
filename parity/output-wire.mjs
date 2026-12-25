import {generateText,streamText,tool,jsonSchema} from 'ai';
import {createOpenAI} from '@ai-sdk/openai';
import {createAnthropic} from '@ai-sdk/anthropic';
import {createGoogleGenerativeAI} from '@ai-sdk/google';
import {createGateway} from '@ai-sdk/gateway';
import {createOpenAICompatible} from '@ai-sdk/openai-compatible';
import {outputFixture} from './output.mjs';

export function outputModel({key,id,supports},fetch){
  const config={apiKey:'fixture',fetch};
  switch(key){
    case 'chat':return createOpenAI(config).chat(id);
    case 'responses':return createOpenAI(config)(id);
    case 'anthropic':return createAnthropic(config)(id);
    case 'google':return createGoogleGenerativeAI(config)(id);
    case 'gateway':return createGateway(config)(id);
    default:return createOpenAICompatible({...config,name:'demo',baseURL:'https://example.com/v1',supportsStructuredOutputs:supports})(id);
  }
}

async function capture(entry){
  let request;
  const model=outputModel(entry,async(_,init)=>{
    request={body:JSON.parse(init.body),beta:init.headers['anthropic-beta']};
    return Response.json({},{status:400});
  });
  const options={model,output:outputFixture(entry),prompt:'hello',maxRetries:0,
    tools:entry.tool?Object.fromEntries((entry.collision?['work','json','json_1']:['work'])
      .map(name=>[name,tool({inputSchema:jsonSchema({type:'object'})})])):undefined,
    toolChoice:entry.choice==='named'?{type:'tool',toolName:'work'}:entry.choice,
    providerOptions:entry.relaxed?{openai:{strictJsonSchema:false}}:undefined};
  try{
    if(entry.stream)await streamText({...options,onError:()=>{}}).consumeStream();
    else await generateText(options);
  }catch(error){if(!request)throw error}
  if(!request)throw new Error('SDK did not send the fixture request');
  return request;
}

export async function testOutputWire(compare){
  const schemas=[
    {type:'object',properties:{title:{type:'string',const:'ok'}},required:['title']},
    {type:'object',properties:{tag:{type:'string',minLength:1,maxLength:20,pattern:'(?=abc)',description:'Tag'},
      limit:{type:'integer',minimum:1,maximum:5},flag:{type:'boolean',const:false}},additionalProperties:false},
    {type:'object',properties:{note:{oneOf:[{type:'string',format:'email'},{type:'null',const:null}]},
      code:{type:'string',format:'unknown'}},propertyNames:{type:'string'}},
    {type:'object',properties:{a:{$ref:'#/$defs/label'}},$defs:{label:{type:'string',const:'label'}}},
    {type:'object'}, {type:'object',additionalProperties:{type:'string'}},
    {type:'object',properties:{nested:{$ref:'#'}}},
    {type:'object',properties:Object.fromEntries(Array.from({length:11},(_,i)=>['k'+i,{type:'string'}]))},
  ];
  const entries=[{kind:'text'},{kind:'json'},{kind:'choice',options:['blue','green']},
    {kind:'array',minItems:1,maxItems:3},...schemas.flatMap(schema=>[{kind:'object',schema},{kind:'array',schema}])];
  for(const provider of [{key:'chat',id:'gpt-4.1-mini'},{key:'responses',id:'gpt-4.1-mini'},
    {key:'compatible',id:'demo'},{key:'compatible',id:'demo',supports:true},
    {key:'google',id:'gemini-2.5-flash'},{key:'anthropic',id:'claude-sonnet-4-5'},
    {key:'anthropic',id:'claude-3-haiku-20240307'}]){
    const cases=[];
    for(const entry of entries)for(const stream of [false,true])for(const tool of [false,true]){
      const common={...provider,...entry,stream,tool};
      cases.push(common,{...common,name:'demo',description:'Allowed answers',relaxed:['chat','responses'].includes(provider.key)});
    }
    await compare('output-wire',cases,capture);
  }
  const routed=[];
  for(const [key,id] of [['google','gemini-2.5-flash'],['google','gemini-3-pro-preview'],['anthropic','claude-3-haiku-20240307']]){
    for(const choice of ['auto','none','required','named'])for(const stream of [false,true]){
      for(const collision of key==='google'?[false,true]:[false]){
        routed.push({key,id,kind:'choice',options:['a','b'],choice,stream,tool:true,collision});
      }
    }
  }
  await compare('output-wire',routed,capture);
}
