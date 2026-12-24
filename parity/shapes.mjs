import {z} from 'zod';
import * as ai from 'ai';

export async function testShapes(compareAsync) {
  const shape={empty:z.object({}),record:z.object({key:z.string(),number:z.number().int().optional(),
    choice:z.enum(['a','b']).nullable()}),nested:z.object({items:z.array(z.object({
      type:z.literal('text'),value:z.union([z.string(),z.number()])}))})};
  const texts = ['{', 'no', '{"__proto__":{}}', ...[null,1,[],{}, {x:true},{key:'K',choice:null,extra:'test'},
    ...[1.2,0,-1,'',true].map(number=>({key:'K',choice:'b',number})),
    ...[null,'hi',false,2].map(value=>({items:[{type:'text',value,extra:true}]})),
    {items:[{type:'wrong',value:'x'}]}].map(v=>JSON.stringify(v))];
  const cases=[['none'],...Object.keys(shape).flatMap(name=>texts.map(t=>[name,t]))];
  for(const resolve of [ai.asSchema,ai.zodSchema]) {
    await compareAsync('shape',cases,async ([kind,text])=>{
      if(kind==='none') return ai.asSchema(undefined).jsonSchema;
      const validator=resolve(shape[kind]);
      const schema=await validator.jsonSchema;
      try {
        return {schema,value:await ai.Output.object({schema:validator}).parseCompleteOutput({text},{})};
      } catch(error) {
        const cause=ai.JSONParseError.isInstance(error.cause)?error.cause.name:undefined;
        return {schema,error:error.name,message:error.message,text:error.text,cause};
      }
    });
  }
}
