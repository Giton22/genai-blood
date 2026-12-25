import {Output,jsonSchema} from 'ai';
import {z} from 'zod';

export function outputFixture(entry){
  const {kind,schema,options,name,description,minItems,maxItems}=entry;
  const validator=schema?jsonSchema(schema):jsonSchema(z.toJSONSchema(z.string(),{target:'draft-7'}),{
    validate:value=>typeof value==='string'?{success:true,value}:{success:false,error:new Error('Invalid shape')},
  });
  return Output[kind]({schema:validator,element:validator,options,name,description,minItems,maxItems});
}

async function resolve(entry){
  const {text,context}=entry;
  let output;
  try {output=outputFixture(entry)}
  catch(e){return {...e,message:e.message}}
  const result={name:output.name,format:await output.responseFormat,
    partial:(await output.parsePartialOutput({text}))?.partial};
  try {result.value=await output.parseCompleteOutput({text},context)}
  catch(e){result.error={...e,message:e.message}}
  return result;
}

export async function testOutput(compare){
  const entries=[
    {kind:'text'},{kind:'json'},{kind:'object'},{kind:'object',schema:{type:'object'}},
    ...[[],[''],['a','ab','abc','b'],['cat','cat'],['🌎','🌍','太阳']].map(options=>({kind:'choice',options})),
    ...[undefined,{},{$schema:'other',type:'number',definitions:{number:{type:'number'}},$defs:{flag:{type:'boolean'}}},
      {$ref:'#/definitions/item',definitions:{item:{type:'string'}}}].flatMap(schema=>
        [{},{minItems:0,maxItems:0},{minItems:2},{maxItems:2},{minItems:1,maxItems:3}].map(bounds=>({kind:'array',schema,...bounds}))),
  ];
  const texts=['','{','{"__proto__":{}}','nonsense','{"elements":[1,','{"elements":["abc","ab',
    '{"result":"b","result":"a"}','{"result":"a","result":"nope"}','{"elements":[3],"elements":["x","y"]}','{"a":1,"b":{"c":1,"c":2},"a":3}',
    '{"a":1,"a":2','{"elements":[{"a":1,"a":2,"b":1}]}','{"elements":["x"],"elements":3}',
    ...[null,1,false,'yes',[],{},...['','a','ab','abc','b','c','cat','🌎','太','太阳',true].map(result=>({result})),
      ...[{},null,'',[1],[],[null,'x'],[''],['x','y'],['a','b','c'],[1,2,3,4]].map(elements=>({elements,extra:true}))]
      .map(value=>JSON.stringify(value))];
  for(const sample of ['{"result":"abc"}','{"result":"cat"}','{"result":"太阳"}','{"elements":["a","b","c"]}']){
    for(let i=1;i<sample.length;i++)texts.push(sample.slice(0,i));
  }
  for(const meta of [{},{name:'',description:''},{name:'forecast',description:'Temperature in °C',
    context:{finishReason:'stop',usage:{inputTokens:3},response:{id:'demo'},ignored:true}}]){
    const cases=entries.flatMap(spec=>[...new Set(texts)].map(text=>({...spec,...meta,text})));
    await compare('output',cases,resolve);
  }
  const invalid=[];
  for(const minItems of [null,0,1.5,-1,'1',false,2])for(const maxItems of [null,-2,0.5,'x',0,1,2]){
    invalid.push({kind:'array',minItems,maxItems,text:'{"elements":["hi"]}'});
  }
  await compare('output',invalid,resolve);
}
