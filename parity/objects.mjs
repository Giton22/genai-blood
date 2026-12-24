import {generateObject,jsonSchema} from 'ai';
import {z} from 'zod';
import {outputModel} from './output-wire.mjs';

export const specs=[
  {kind:'json'},
  {kind:'choice',options:['cat','catalog','dog']},
  {kind:'object',name:'named',description:'Object',schema:{type:'object',properties:{x:{type:'number'}}}},
  {kind:'object'},
  {kind:'array',schema:{type:'number'}},
  {kind:'array',name:'words',description:'Word list'},
];

const text=value=>({type:'text',text:value});
const user=content=>({role:'user',content});
const assistant=content=>({role:'assistant',content});
const system=content=>({role:'system',content});
const call=id=>({type:'tool-call',toolCallId:id,toolName:'weather',input:{city:id}});
const results=(id,output={type:'json',value:{weather:'sun'}})=>({role:'tool',
  content:[{type:'tool-result',toolCallId:id,toolName:'weather',output}]});

export function promptCases(base){
  const first=user('Hello');
  const history=[first,assistant('How may I help?'),user('Weather?')];
  const image={type:'file',data:'AAEC',mediaType:'image/png',filename:'a.png'};
  const sources=[
    {messages:history},{prompt:history},{prompt:'Weather?',instructions:'Extract'},
    {system:system('Summarize'),messages:history},
    {instructions:[system('One'),system('Two')],system:'ignored',prompt:history},
    {messages:[user([text(''),text('Hello')]),assistant([text(''),text('Ok')]),user([text('more')])]},
    {messages:[user([text('Hello'),text('雪')]),assistant([text('Hello'),text('!')]),user('next')]},
    {messages:[first,user('two'),assistant('hi'),assistant('hello'),first]},
    {messages:[first,assistant('  yes  ')]},
    {messages:[user([text('Describe'),image])]},
    {messages:[user([{...image,data:{type:'data',data:'AAEC'}}])]},
    {prompt:[user([{...image,data:'data:image/png;base64,AAEC',mediaType:'image/jpeg'}])]},
    {messages:[user([{type:'image',image:'iVBORw0KGgo=',mediaType:'image/jpeg'}])]},
    {messages:[first,assistant([call('A')]),results('A')]},
    {messages:[first,assistant([text('Checking'),call('A'),text('Weather')]),results('A'),first]},
    {messages:[first,assistant([call('A'),call('B')]),results('B'),results('A'),user('Compare')]},
    {messages:[first,assistant([call('A'),{type:'tool-approval-request',approvalId:'ok',toolCallId:'A'}]),
      {role:'tool',content:[{type:'tool-approval-response',approvalId:'ok',approved:true}]},results('A')]},
    ...[{type:'text',value:'ok'},{type:'error-text',value:'error'},{type:'error-json',value:{error:1}},
      {type:'execution-denied',reason:'declined'}].map(output=>({messages:[first,assistant([call('A')]),results('A',output)]})),
    {messages:[first,assistant([call('A')]),results('A'),assistant([call('B'),call('A')])]},
    {messages:[first,assistant([call('A'),call('B'),call('C'),call('D')]),results('A')]},
    {messages:[]},{prompt:[]},{messages:[system('untrusted'),first]},{prompt:[system('untrusted'),first]},
    {messages:[{role:'x',content:'no'}]},
    {prompt:[first,assistant([call('A')])]},
    {messages:[first,assistant([call('B'),call('C'),call('A')]),results('C'),first]},
  ];
  return [...sources.map(source=>({...base,source})),
    {...base,source:{messages:[system('trusted'),first]},trusted:true},
    {...base,source:{instructions:'First',messages:[system('trusted'),first]},trusted:true}];
}

export function settings(input,trace){
  const {kind,schema,options,name,description,sampling,throwHooks,repair}=input;
  const event=name=>e=>{
    trace.push([name,e]);
    if(throwHooks)throw new Error('dropped observer error');
  };
  const output=kind==='json'?'no-schema':kind==='choice'?'enum':kind;
  const validator=schema?jsonSchema(schema):jsonSchema(z.toJSONSchema(z.string(),{target:'draft-7'}),{
    validate:value=>typeof value==='string'?{success:true,value}:{success:false,error:new Error('Invalid shape')},
  });
  return {...(input.source??{prompt:'hello'}),allowSystemInMessages:input.trusted,maxRetries:0,output,enum:options,schemaName:name,schemaDescription:description,
    ...(output==='object'||output==='array'?{schema:validator}:{}),
    ...(sampling?{system:'Be concise.',temperature:0.5,topP:0.8,maxOutputTokens:128,presencePenalty:0.25,
      frequencyPenalty:0.75,seed:7}:{}),
    _internal:{generateId:()=> 'aiobj-test',currentDate:()=>new Date(1234),now:()=>1},
    onStart:event('onStart'),onStepStart:event('onStepStart'),onStepEnd:event('onStepEnd'),onFinish:event('onFinish'),
    repairText:info=>{trace.push(['repair',info]);return repair??null},
  };
}

async function generate(input){
  const trace=['object'];
  const model=outputModel(input,async(_,init)=>{
    trace.push(['post',JSON.parse(init.body)]);
    return Response.json(input.reply,{headers:{'x-test':'ok'}});
  });
  try{
    const result=await generateObject({model,...settings(input,trace)});
    trace.push(['result',result]);
    const response=result.toJsonResponse({status:201,headers:input.headers});
    if(response.status!==201)throw new Error('Wrong status');
    trace.push(['headers',Object.fromEntries(response.headers)],['body',await response.text()]);
  }catch(e){trace.push(['failed',{...e,message:e.message}])}
  return trace;
}

export async function testObjects(compare){
  const texts=[null,'','{','not-json','null','"hello"','{"a":1}','{"result":"cat"}','{"result":"z"}',
    '{"elements":[]}','{"elements":[1,2]}','{"elements":["a","b"]}'];
  const common={key:'chat',id:'gpt-4.1-mini'};
  await compare('generate-object',promptCases({...common,...specs[0],reply:{
    choices:[{index:0,message:{role:'assistant',content:'true'},finish_reason:'stop'}],
  }}),generate);
  for(const repair of [null,'{','{"result":"dog"}','{"elements":["fixed"]}','"fixed"']){
    const cases=[];
    for(const [i,spec] of specs.entries())for(const [j,content] of texts.entries()){
      const reply={choices:[{index:0,message:{role:'assistant',content},finish_reason:j%3?'stop':'length'}],
        ...(j%2?{id:'response',created:123,model:'real',usage:{prompt_tokens:2,completion_tokens:3}}:{})};
      cases.push({...common,...spec,repair,reply,sampling:i%2===0,throwHooks:j%4===0,
        headers:j%2?{'Content-Type':'application/x-test','X-Result':'yes'}:undefined});
    }
    await compare('generate-object',cases,generate);
  }
  const responses=[];
  for(const spec of specs)for(const text of ['{"result":"dog"}','{"elements":["abc"]}','"fixed"','null','{']){
    for(const phase of [undefined,'final_answer']){
      const msg=(id,phase,...parts)=>({id,type:'message',role:'assistant',phase,
        content:parts.map(text=>({type:'output_text',text,annotations:[]}))});
      const reply={id:'resp',model:'gpt-4.1-mini',status:'completed',created_at:123,service_tier:'default',
        usage:{input_tokens:2,output_tokens:3,total_tokens:5},output:[
          msg('m1','commentary','thinking'),msg('m2',phase,'"old"'),msg('m3',phase,text.slice(0,1),text.slice(1)),
          msg('m4','commentary','after'),
        ]};
      responses.push({...spec,reply,id:'gpt-4.1-mini',key:'responses'});
    }
  }
  await compare('generate-object',responses,generate);
  await compare('generate-object',promptCases(responses[0]),generate);
  for(const [key,id] of [['anthropic','claude-sonnet-4-5'],['compatible','demo'],['google','gemini-2.5-flash']]){
    const providerCases=[];
    for(const spec of specs)for(const text of ['{"result":"dog"}','{"elements":["abc"]}','"fixed"','null','{']){
      const reply=key==='anthropic'?{id:'m',model:id,type:'message',role:'assistant',
        content:[{type:'thinking',thinking:'A',signature:'a'},{type:'thinking',thinking:'B',signature:'b'},{type:'text',text}],
        stop_reason:'end_turn',usage:{input_tokens:2,output_tokens:3}}:
        key==='google'?{candidates:[{index:0,finishReason:'STOP',content:{role:'model',parts:[{text}]}}],
          usageMetadata:{promptTokenCount:2,candidatesTokenCount:3,totalTokenCount:5}}:
          {choices:[{index:0,message:{role:'assistant',content:text},finish_reason:'stop'}],
            usage:{prompt_tokens:2,completion_tokens:3}};
      providerCases.push({...spec,reply,id,key});
    }
    await compare('generate-object',providerCases,generate);
    await compare('generate-object',promptCases(providerCases[0]),generate);
  }
}
