import {readFileSync} from 'node:fs';
import {compareRequests} from './provider-options.mjs';

const source=readFileSync(new URL('./node_modules/@ai-sdk/google/src/google-model-catalog.ts',import.meta.url),'utf8');
const listed=[...source.slice(source.indexOf('const modelDefinitions'),source.indexOf('export type GoogleModelDefinitions'))
  .matchAll(/^  (?:'([^']+)'|([a-z]+)): \{/gm)].map(match=>match[1]??match[2]);
const models=[...new Set([...listed,'gemini-1.0-pro','gemini-1.5-flash','gemini-1','gemini-1x','gemini-10-pro','gemini-pro','gemini-pro-vision','gemini-pro-x',
  'gemini-2','gemini-2.5','gemini-2.50-pro','gemini-20-flash','gemini-robotics-er-1.5','gemini-robotics-er-2','gemini-3-pro','gemini-3.6-flash-001',
  'gemini-3.7-flash-001','gemini-3.7-flash-lite','gemini-3.10-flash','gemini-3-flash','gemini-4-flash','gemini-4.0-flash','gemini-4-pro','gemini-12-pro',
  'gemini-3.1-pro','gemini-3-pro-image','gemini-4-hydrogen-001','gemini-4-neon-x','gemini-4-argon-001','gemini-flash-latest-x','GEMINI-3-PRO','Gemini-2.5-Pro',
  'Gemini-3-Pro-Image','gemini-2.5-pro-001','gemini-2.5-flash-001','gemini-nano-banana-4','nano-banana-x','gemma-9','Gemma-9','xgemma-9',
  'x.gemini-3-pro','my-gemini-3-pro','xgemini-3-pro','tunedModels/abc','tunedModels/gemini-3-pro','publishers/google/models/gemini-2.5-flash',
  'models/gemini-3.5-flash','models/gemini-2.5-pro','x/gemini-1.5-pro','x/gemma-3','custom'])];
const schema=(properties,extra={})=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false,...extra});
const city={kind:'object',schema:schema({city:{type:'string'}})};
const levels=['provider-default','none','minimal','low','medium','high','xhigh'];
const choices=[undefined,'none','required',{type:'tool',toolName:'lookup'}];

/** What each model accepts: sampling, thinking, instructions and JSON answers beside tools. */
export async function testGoogleModels(compare){
  const rows=[];
  for(const id of models){
    const add=(settings,extra={},google)=>rows.push({provider:'gemini',id,settings,...extra,...(google&&{providerOptions:{google}})});
    for(const settings of [{},{temperature:.5,topP:.5,topK:3,seed:1,stopSequences:['x'],maxOutputTokens:100},{stopSequences:[]},{frequencyPenalty:.1},{presencePenalty:.1},
      {frequencyPenalty:0,presencePenalty:0}])add(settings,{instructions:'Be brief'});
    for(const reasoning of levels){
      add({reasoning});
      add({reasoning,frequencyPenalty:.1},{tools:true},{thinkingConfig:{includeThoughts:true}});
    }
    add({reasoning:'high'},{},{thinkingConfig:{thinkingBudget:5}});
    add({reasoning:'none'},{},{thinkingConfig:{thinkingLevel:'low'}});
    add({reasoning:'none'},{},{thinkingConfig:{}});
    for(const toolChoice of choices)for(const output of [undefined,city,{kind:'json'}])add({},{tools:true,toolChoice,output});
    add({},{messages:[{role:'user',content:'Hi'},{role:'assistant',content:[
      {type:'tool-call',toolCallId:'a',toolName:'lookup',input:{city:'Rome'}},{type:'tool-call',toolCallId:'b',toolName:'lookup',input:{city:'Oslo'}}]},
      {role:'tool',content:['a','b'].map(toolCallId=>({type:'tool-result',toolCallId,toolName:'lookup',output:{type:'text',value:'ok'}}))}],tools:true,instructions:'Be brief'});
  }
  await compareRequests(compare,rows);
}

const image=(...pairs)=>pairs.map(([key,value])=>({[key]:value}));
const values={
  responseModalities:[[],['TEXT'],['TEXT','IMAGE','AUDIO'],['text'],'TEXT'],
  thinkingConfig:[{},{thinkingBudget:0},{thinkingBudget:1.5},{thinkingBudget:'1'},{includeThoughts:true},{includeThoughts:false,thinkingLevel:'xhigh'},
    {thinkingLevel:'max'},{thinkingBudget:null},{extra:1},'x'],
  cachedContent:['cachedContents/a','',1],cacheControl:[{mode:'OFF'},{mode:'ON'},{},'OFF'],structuredOutputs:[true,false,'x'],
  safetySettings:[[],[{category:'HARM_CATEGORY_JAILBREAK',threshold:'OFF'}],[{category:'HARM_CATEGORY_X',threshold:'OFF'}],
    [{category:'HARM_CATEGORY_HARASSMENT'}],[{category:'HARM_CATEGORY_IMAGE_HATE',threshold:'BLOCK_NONE',extra:1},{category:'HARM_CATEGORY_CIVIC_INTEGRITY',threshold:'BLOCK_ONLY_HIGH'}],{}],
  threshold:['BLOCK_NONE','HARM_BLOCK_THRESHOLD_UNSPECIFIED','x'],audioTimestamp:[true,false,1],labels:[{},{a:'b',c:'d'},{a:1},[]],
  mediaResolution:['MEDIA_RESOLUTION_UNSPECIFIED','MEDIA_RESOLUTION_LOW','LOW'],
  imageConfig:[{},...image(['aspectRatio','16:9'],['aspectRatio','2:1'],['imageSize','512'],['imageSize','4K'],['imageSize','3K'],['background','TRANSPARENT'],
    ['background','x'],['task','UPSCALE'],['task','x'],['personGeneration','ALLOW_ALL'],['personGeneration','x'],['prominentPeople','ALLOW_PROMINENT_PEOPLE'],
    ['prominentPeople','x'],['imageOutputOptions',{}],['imageOutputOptions',{mimeType:'image/png',compressionQuality:3,extra:1}],['imageOutputOptions',{mimeType:'image/gif'}],['extra',1]),
    {aspectRatio:'1:1',personGeneration:'ALLOW_NONE',imageOutputOptions:{compressionQuality:3}},
    {imageOutputOptions:{},prominentPeople:'BLOCK_PROMINENT_PEOPLE',personGeneration:'ALLOW_ADULT'},'x'],
  retrievalConfig:[{},{latLng:{latitude:1.5,longitude:-2}},{latLng:{latitude:1}},{extra:1},'x'],streamFunctionCallArguments:[true,false,'x'],
  serviceTier:['standard','flex','priority','auto'],continuationToken:['t','',1],sharedRequestType:['priority','flex','standard','x'],requestType:['shared','x'],
};
const everything={responseModalities:['TEXT'],thinkingConfig:{includeThoughts:true},cachedContent:'c',cacheControl:{mode:'OFF'},threshold:'BLOCK_NONE',audioTimestamp:true,
  labels:{a:'b'},mediaResolution:'MEDIA_RESOLUTION_HIGH',imageConfig:{aspectRatio:'1:1',personGeneration:'ALLOW_ALL'},retrievalConfig:{latLng:{latitude:1,longitude:2}},
  streamFunctionCallArguments:true,serviceTier:'flex',continuationToken:'t',sharedRequestType:'flex',requestType:'shared'};

export async function testGoogleOptions(compare){
  const rows=[];
  const add=(google,extra={})=>rows.push({provider:'gemini',providerOptions:{google},...extra});
  for(const [key,list] of Object.entries(values))for(const value of [...list,null])for(const id of ['gemini-2.5-flash','gemini-3.5-flash']){
    add({[key]:value},{id});
    add({[key]:value},{id,tools:true,instructions:'Be brief',output:city,settings:{reasoning:'high',frequencyPenalty:.1}});
  }
  for(const google of [null,1,'x',[],{},{unknown:1},everything,{safetySettings:[],threshold:'OFF'},{retrievalConfig:{latLng:{latitude:1,longitude:2}}}])
    for(const toolChoice of choices)for(const strict of [undefined,true,false])for(const output of [undefined,city])
      add(google,{id:'gemini-3.5-flash',tools:true,toolChoice,strict,output});
  for(const providerOptions of [{vertex:everything},{googleVertex:everything},{vertex:{threshold:'OFF'},google:{serviceTier:'flex'}}])
    rows.push({provider:'gemini',providerOptions});
  // Schemas keep every keyword except const, which becomes a single choice.
  const fixed={const:'a'},nested={type:'object',properties:{a:fixed}};
  for(const structuredOutputs of [undefined,true,false]){
    for(const keywords of [fixed,{const:null},{const:'a',enum:['b']},{const:{const:1}},{items:fixed},{items:[fixed,true]},{additionalProperties:fixed},
      {additionalProperties:true},{anyOf:[fixed,{type:'null'}]},{oneOf:[nested,false]},{allOf:[fixed]},{not:fixed},{if:fixed},{prefixItems:[fixed]},
      {patternProperties:{a:fixed}},{pattern:'(?=a)',minLength:1},nested])add({structuredOutputs},{output:{kind:'object',schema:schema({a:keywords},{$defs:{item:fixed},definitions:{item:fixed}})}});
    for(const output of [{kind:'json'},{kind:'text'},{kind:'array',schema:fixed},{kind:'choice',options:['a','b']},{...city,name:'n',description:'d'}])
      for(const tools of [false,true])add({structuredOutputs},{output,tools});
  }
  await compareRequests(compare,rows);
}

/** Calls replayed to a model that signs them need a signature or a marker. */
export async function testGoogleHistory(compare){
  const rows=[],google=(options)=>({providerOptions:{google:options}});
  const call=(toolCallId,toolName,options)=>({type:'tool-call',toolCallId,toolName,input:{city:'Rome'},...(options!==undefined&&google(options))});
  const server=(id,options={})=>({...call(id,'google_search',{serverToolCallId:id,serverToolType:'GOOGLE_SEARCH_WEB',...options}),providerExecuted:true});
  const code={type:'tool-call',toolCallId:'x',toolName:'code_execution',input:{language:'PYTHON',code:'1'},providerExecuted:true};
  const signed={thoughtSignature:'s'},text={type:'text',text:'Hello'};
  const turns=[[call('a','lookup')],[call('a','lookup',signed)],[call('a','lookup',signed),call('b','lookup')],[call('a','lookup'),call('b','lookup',signed),call('c','lookup')],
    [call('a','lookup'),call('b','find'),call('c','lookup')],[call('a','lookup',{})],[call('a','lookup',{thoughtSignature:null})],[call('a','lookup',{thoughtSignature:''})],
    [call('a','lookup',{thoughtSignature:5})],[server('w')],[server('w',signed),call('a','lookup')],[server('w'),call('a','lookup',signed)],[server('w',{thoughtSignature:null})],
    [text,server('w'),text,call('a','lookup'),text],[code,call('a','lookup')],[{...text,...google(signed)},call('a','lookup')],
    [{type:'reasoning',text:'plan',...google(signed)},call('a','lookup')]];
  for(const id of ['gemini-2.5-flash','gemini-3.5-flash','gemini-3-pro-image-preview','gemini-nano-banana-3','gemma-3-12b-it'])for(const content of turns)for(const again of [false,true]){
    const turn=(content,name)=>{
      const parts=content.map(part=>part.toolCallId?{...part,toolCallId:name+part.toolCallId}:part),asked=parts.filter(part=>part.type==='tool-call'&&!part.providerExecuted);
      return [{role:'user',content:'Hi'},{role:'assistant',content:parts},...(asked.length?[{role:'tool',content:asked.map(part=>
        ({type:'tool-result',toolCallId:part.toolCallId,toolName:part.toolName,output:{type:'text',value:'ok'}}))}]:[])];
    };
    rows.push({provider:'gemini',id,tools:true,instructions:'Be brief',settings:{reasoning:'none',frequencyPenalty:.1},
      messages:[...turn(content,'1'),...(again?turn(content,'2'):[]),{role:'user',content:'Again'}]});
  }
  for(const id of ['gemma-3-12b-it','gemini-2.5-flash'])for(const instructions of [undefined,'','Be brief',[{role:'system',content:'One'},{role:'system',content:'Two'}],{role:'system',content:'One'}])
    for(const messages of [undefined,[{role:'user',content:[]}],[{role:'user',content:[text,text]}],[{role:'assistant',content:'Hello'},{role:'user',content:'Hi'}]])
      rows.push({provider:'gemini',id,instructions,messages});
  await compareRequests(compare,rows);
}
