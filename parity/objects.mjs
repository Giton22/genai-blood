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
  return {prompt:'hello',maxRetries:0,output,enum:options,schemaName:name,schemaDescription:description,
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
  }
}
