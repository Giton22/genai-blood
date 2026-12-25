// Tools with any JSON Schema, and tools whose Zod schema changes the input.
import {ToolLoopAgent,Output,asSchema,generateText,jsonSchema,tool} from 'ai';
import {createOpenAI} from '@ai-sdk/openai';
import {createOpenAICompatible} from '@ai-sdk/openai-compatible';
import {createGoogleGenerativeAI} from '@ai-sdk/google';
import {createAnthropic} from '@ai-sdk/anthropic';
import {build,shapes} from './schema-audit.mjs';

let state;
const random = n=>{ state = Math.imul(state^state>>>15,2246822519)+0x9e3779b9|0; const x = state^state>>>13; return (x>>>0)%n; };
const pick = list=>list[random(list.length)], chance = n=>random(n)===0;

const names = ['a','b','2','10','a b','é','type','properties','$ref','anyOf'];
function schemaMap(depth) {
  return Object.fromEntries(Array.from({length:random(4)},()=>[pick(names),randomSchema(depth-1)]));
}
const keywords = {
  type:()=>pick(['object','string','array','number','integer','boolean','null',['string','null'],['object','array']]),
  description:()=>pick(['','Text “x”\n']), title:()=>'T', default:()=>pick([null,1,'x',{b:1,a:[1.50]}]), examples:()=>[1,{a:null}],
  enum:()=>pick([['a','b'],[1,null,'x'],[]]), const:()=>pick([1,'a',null,{x:1}]), format:()=>pick(['email','date-time','uuid','int64','made-up']),
  pattern:()=>pick(['^a+$','[','(?<=x)y']), minLength:()=>random(4), maxLength:()=>random(9), minimum:()=>pick([0,-1.5,1e21]), maximum:()=>9,
  exclusiveMinimum:()=>pick([0,true]), exclusiveMaximum:()=>5, multipleOf:()=>pick([2,0.1]), minItems:()=>random(3), maxItems:()=>random(5), uniqueItems:()=>true,
  items:depth=>chance(4)?[randomSchema(depth-1),randomSchema(depth-1)]:randomSchema(depth-1), prefixItems:depth=>[randomSchema(depth-1)], additionalItems:()=>false,
  contains:depth=>randomSchema(depth-1), properties:schemaMap, patternProperties:schemaMap, definitions:schemaMap, $defs:schemaMap,
  additionalProperties:depth=>pick([true,false,randomSchema(depth-1)]), propertyNames:()=>({pattern:'^a'}), minProperties:()=>1, required:()=>pick([[],['a'],['a','missing']]),
  anyOf:depth=>[randomSchema(depth-1),randomSchema(depth-1)], oneOf:depth=>[randomSchema(depth-1),randomSchema(depth-1)], allOf:depth=>[randomSchema(depth-1)],
  not:()=>({}), if:()=>({type:'string'}), then:()=>true, else:depth=>randomSchema(depth-1), dependencies:depth=>({a:['b'],b:randomSchema(depth-1)}), $ref:()=>pick(['#','#/$defs/a','https://example.com/s.json']), $schema:()=>'http://json-schema.org/draft-07/schema#', $id:()=>'x',
  nullable:()=>true, 'x-order':()=>[2,1], deprecated:()=>false, unevaluatedProperties:()=>false, $comment:()=>'c',
};
function randomSchema(depth) {
  if (depth<=0||chance(8)) return pick([{},true,false,{type:'string'},{type:'integer'}]);
  const out = {};
  for (let i=random(5)+1;i>0;i--) { const key = pick(Object.keys(keywords)); out[key] = keywords[key](depth); }
  return out;
}

// The key order inside a schema counts, too.
function ordered(rows) {
  const schemas = [], places = ['parameters','input_schema','parametersJsonSchema','responseJsonSchema','schema'];
  const visit = value=>{ for (const [key,item] of Object.entries(value??{})) if (places.includes(key)) schemas.push(JSON.stringify(item)); else if (typeof item==='object') visit(item); };
  visit(rows);
  return {rows,schemas};
}

const models = {chat:['gpt-4.1-mini','gpt-5'],responses:['gpt-4.1-mini','gpt-5'],compatible:['demo'],anthropic:['claude-sonnet-4-5','claude-3-5-haiku-latest'],
  gemini:['gemini-2.5-flash','gemini-3-pro-preview']};
async function requestText({provider,id,schema,strict,output}) {
  let sent;
  const config = {apiKey:'synthetic',fetch:async (_url,init)=>{ sent = init.body; return Response.json({},{status:400}); }};
  const model = {chat:createOpenAI(config).chat,responses:createOpenAI(config),anthropic:createAnthropic(config),gemini:createGoogleGenerativeAI(config),
    compatible:createOpenAICompatible({...config,name:'demo',baseURL:'https://example.com/v1',supportsStructuredOutputs:true})}[provider](id);
  try {
    await generateText({model,prompt:'Hello',maxRetries:0,maxOutputTokens:1024,
      ...(output?{output:Output.object({schema:jsonSchema(schema)})}:{tools:{lookup:tool({description:'d',strict,inputSchema:jsonSchema(schema)})}})});
  } catch (error) { if (!sent) return {error:error.name}; }
  const body = JSON.parse(sent);
  return ordered([body.tools,body.response_format,body.text,body.output_config,body.generationConfig].map(one=>one??null));
}

const chat = message=>({choices:[{index:0,message:{role:'assistant',...message},finish_reason:message.tool_calls?'tool_calls':'stop'}]});
function toolset({tools,refine},log) {
  return Object.fromEntries(tools.map(({name,shape,schema})=>[name,tool({
    inputSchema:shape?build(shape):jsonSchema(schema),
    onInputAvailable:({input})=>{ log.available.push(JSON.stringify(input)); },
    execute:input=>{ log.runs.push(JSON.stringify(input)); return 'ok'; },
  })]));
}
async function agentTrace(input) {
  const log = {available:[],runs:[]};
  let requests = 0;
  const api = createOpenAI({apiKey:'synthetic',fetch:async (_url,init)=>Response.json(requests++===0?input.first:chat({content:init.body}))});
  let id = 0;
  const agent = new ToolLoopAgent({model:api.chat('gpt-4.1-mini'),maxRetries:0,toolCallConcurrency:1,tools:toolset(input,log),
    toolApproval:input.approval?()=>'user-approval':undefined,
    experimental_refineToolInput:input.refine?Object.fromEntries(input.tools.map(({name})=>[name,value=>({...value,refined:true})])):undefined,
    experimental_generateId:()=>'approval-'+id++});
  const messages = [{role:'user',content:'hello'}];
  let run;
  try { run = await agent.generate({messages}); }
  catch (error) { if (requests) throw error; return {...log,calls:[],pending:[],text:JSON.stringify({error:error.name})}; }
  log.calls = run.steps[0].toolCalls.map(call=>[call.toolName,JSON.stringify(call.input),!!call.invalid]);
  const pending = run.response.messages.flatMap(message=>Array.isArray(message.content)?message.content:[]).filter(part=>part.type==='tool-approval-request');
  log.pending = pending.map(part=>[part.toolCallId,'inputSchemaInput' in part?JSON.stringify(part.inputSchemaInput):null]);
  log.text = run.text;
  if (pending.length) {
    const next = await agent.generate({messages:[...messages,...run.response.messages,
      {role:'tool',content:pending.map(({approvalId})=>({type:'tool-approval-response',approvalId,approved:true}))}]});
    log.text = next.text;
  }
  return log;
}
// Zod's own description of a refused input is not reproduced.
function withoutIssues(log) {
  if (Array.isArray(log)) { // Blood writes one event after the other.
    const events = log;
    log = {available:[],runs:[],calls:[],pending:[],text:''};
    for (const [name,value] of events.slice(1)) name==='text'?log.text=value:log[name].push(value);
  }
  const hide = text=>text.replace(/(Type validation failed: Value: [^]*?\.\\nError message: )[^]*/,'$1');
  const body = log.text&&JSON.parse(log.text);
  for (const message of body?.messages??[]) if (message.role==='tool'&&typeof message.content==='string') message.content = hide(message.content);
  return {...log,text:body};
}

export async function testToolSchemas(compareAsync) {
  state = 20251225;
  const requests = [];
  for (const [provider,ids] of Object.entries(models)) for (const id of ids) for (let i=0;i<120;i++) {
    const schema = chance(3)?randomSchema(4):{type:'object',...randomSchema(4)};
    requests.push({provider,id,schema,output:i%4===3,...(i%2?{strict:i%3===0}:{})});
  }
  await compareAsync('tool-schema-wire',requests,requestText,result=>result.text?ordered(JSON.parse(result.text)):result);

  // A shape that Zod refuses to build has its own comparison in schema-audit.mjs.
  const buildable = shape=>{ try { asSchema(build(shape)).jsonSchema; build(shape).safeParse({}); return true; } catch { return false; } };
  const usable = shapes.filter(([shape])=>buildable(shape)&&buildable(['object',{v:shape}])), cases = [];
  for (const [shape,values] of usable) for (let i=0;i<4;i++) {
    const args = Array.from({length:2},()=>JSON.stringify({v:pick(values),...(chance(2)?{more:{b:1}}:{})}));
    if (chance(6)) args.push(pick(['','{','null','{"v":1,"v":2}','{"v":"a","v":"ab"}','[]','{"10":1,"2":1,"v":true}']));
    const tools = [{name:'work',shape:['object',{v:shape,n:{of:'number',steps:[['default',7]]}}]},{name:'raw',schema:{type:'object',properties:{v:{pattern:'^x',type:['string']}},required:['q'],'x-any':1}}];
    const tool_calls = args.map((text,j)=>({id:'c'+j,type:'function',function:{name:chance(5)?'raw':'work',arguments:text}}));
    cases.push({tools,first:chat({content:null,tool_calls}),approval:chance(2),refine:chance(4)});
  }
  await compareAsync('tool-schema-agent',cases,agentTrace,withoutIssues);
}
