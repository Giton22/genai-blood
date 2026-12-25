// Random saved histories: validate them with every mix of schemas, then convert
// them for a tool list. The callbacks return the arguments that they receive.
import assert from 'node:assert/strict';
import * as ai from 'ai';
import {z} from 'zod';

const random = seed => () => {
  seed = (seed+0x6D2B79F5)|0;
  let t = Math.imul(seed^(seed>>>15),1|seed);
  t = (t+Math.imul(t^(t>>>7),61|t))^t;
  return ((t^(t>>>14))>>>0)/4294967296;
};
const clean = value => JSON.parse(JSON.stringify(value));
const named = z.object({name:z.string()});
const shapes = {name:named,'name?':named.optional(),string:z.string(),boolean:z.boolean(),'boolean?':z.boolean().optional(),list:z.array(named),number:z.number()};
const refines = {same:value=>value,rename:value=>({name:value.name+'!'}),fail:()=>{ throw new Error('Tool input refinement failed.'); }};

function randomHistories() {
  const next = random(11), pick = list => list[Math.floor(next()*list.length)], chance = odds => next() < odds;
  const maybe = (odds,fields) => chance(odds) ? fields : {};
  const meta = () => pick([{a:{n:1}},{a:{n:2},b:{}},{b:{m:[1,{x:null}]}},{}]);
  const metadata = (odds,...keys) => Object.assign({},...keys.map(key=>maybe(odds,{[key]:meta()})));
  const url = () => pick(['https://example.invalid/a/../b?q=1','data:text/plain;base64,QQ==','https://EXAMPLE.invalid',...(chance(0.05) ? ['u',''] : [])]);
  const value = () => pick([{name:'n'},{name:'n',more:1},{name:1},{},[],[{name:'n',x:1}],'text','',null,0,1.5,true,false]);
  const name = () => pick(['run','run','plain','gone','toString','']);
  const text = () => ({type:'text',text:pick(['Hi','',' é🌍']),...metadata(0.3,'providerMetadata'),...maybe(0.2,{state:pick(['done','streaming'])})});
  const file = () => ({type:'file',mediaType:pick(['text/plain','image/png']),url:url(),...maybe(0.4,{filename:'f'}),...maybe(0.3,{providerReference:{a:'r'}}),...metadata(0.3,'providerMetadata')});
  const approval = state => ({id:pick(['p','q']),...maybe(0.2,{isAutomatic:chance(0.5)}),...maybe(0.2,{requestReason:pick(['why',''])}),...maybe(0.2,{signature:pick(['s',''])}),
    ...maybe(0.2,{descriptor:{d:1}}),...maybe(0.3,{inputSchemaInput:value()}),
    ...(state === 'approval-requested' ? {} : {approved:state === 'output-denied' ? false : state === 'approval-responded' ? chance(0.5) : true,...maybe(0.5,{reason:pick(['no',''])})})});
  const tool = () => {
    const state = pick(['input-streaming','input-available','approval-requested','approval-responded','output-available','output-available','output-available','output-error','output-error','output-denied']);
    const needs = state.startsWith('approval') || state === 'output-denied';
    return {...(chance(0.6) ? {type:'tool-'+name()} : {type:'dynamic-tool',toolName:name(),...maybe(0.5,{dynamic:false})}),toolCallId:pick(['c','d','e']),state,
      ...maybe(0.85,{input:chance(0.7) ? {name:'n'} : value()}),...maybe(0.25,{providerExecuted:chance(0.7)}),...maybe(0.1,{title:'T',toolMetadata:{k:[1]}}),...metadata(0.25,'callProviderMetadata'),
      ...(state === 'output-available' ? {...maybe(0.95,{output:value()}),...maybe(0.2,{preliminary:chance(0.7)}),...metadata(0.25,'resultProviderMetadata')} : {}),
      ...(state === 'output-error' ? {errorText:pick(['bad','']),...maybe(0.3,{rawInput:value()}),...metadata(0.25,'resultProviderMetadata')} : {}),
      ...(needs || !state.startsWith('input') && chance(0.3) ? {approval:approval(state)} : {})};
  };
  const result = () => ({type:'tool-result',toolCallId:pick(['c','d','e']),toolName:pick(['run','plain']),output:{type:'text',value:'busy'},...maybe(0.2,{providerOptions:meta()})});
  const step = () => ({type:'step-start',...maybe(0.4,{runningToolResults:Array.from({length:Math.floor(next()*3)},result)}),...maybe(0.4,{lateToolCallIds:Array.from({length:Math.floor(next()*3)},()=>pick(['c','d','e','x']))})});
  const part = () => {
    const at = next();
    if (at < 0.42) return tool();
    if (at < 0.6) return step();
    if (at < 0.7) return text();
    if (at < 0.75) return file();
    if (at < 0.85) return {type:pick(['data-test','data-test','data-num','data-skip','data-','data-gone']),...maybe(0.5,{id:pick(['i',''])}),...maybe(0.95,{data:chance(0.6) ? {name:'n',more:2} : value()})};
    return pick([()=>({type:'reasoning',text:'why',...maybe(0.3,{id:'r'}),...metadata(0.4,'providerMetadata')}),()=>({type:'custom',kind:'a.b',...metadata(0.4,'providerMetadata')}),
      ()=>({type:'reasoning-file',mediaType:'image/png',url:url(),...metadata(0.4,'providerMetadata')}),()=>({type:'source-url',sourceId:'s',url:'u'}),()=>({type:'source-document',sourceId:'s',mediaType:'a/b',title:'t'}),
      ()=>({type:'steering-message',id:'s',parts:Array.from({length:Math.floor(next()*3)},()=>chance(0.6) ? text() : file())})])();
  };
  const message = id => {
    const role = pick(['assistant','assistant','assistant','user','system']), parts = Array.from({length:Math.floor(next()*(role === 'assistant' ? 9 : 3))+(role === 'assistant' ? 0 : 1)},part);
    return {id:pick([id,id,'']),role,parts:role === 'assistant' || chance(0.2) ? parts : [text(),...parts.map(()=>chance(0.5) ? text() : part())],...maybe(0.6,{metadata:chance(0.6) ? {name:'n',more:1} : value()})};
  };
  const cases = [];
  for (let n=0;n<8000;n++) {
    const tools = chance(0.5) ? undefined : ['run','plain','toString',''].filter(()=>chance(0.6)).map(name=>({name,input:pick(['name','name','name?','string']),
      ...maybe(0.3,{output:pick(['boolean','boolean?','name'])}),...maybe(0.4,{refine:pick(Object.keys(refines))})}));
    cases.push(clean({what:'audit-history',messages:Array.from({length:1+Math.floor(next()*3)},(_,i)=>message('m'+i)),
      ...maybe(0.3,{metadata:pick(['name','name?','name?','string','list'])}),...maybe(0.3,{data:{test:pick(['name','name?']),num:pick(['number','name']),skip:'name?','':'name?',...maybe(0.5,{gone:'name'})}}),tools,
      known:chance(0.3) ? undefined : ['run','plain','toString',''].filter(()=>chance(0.5)),format:chance(0.5),convertData:chance(0.6),ignore:chance(0.3),raw:chance(0.5)}));
  }
  return cases;
}

const describe = error => {
  if ((error instanceof TypeError && error.code !== 'ERR_INVALID_URL') || error instanceof RangeError) throw error;
  return error;
};
// Everything that the SDK logs during one case.
const warnings = [];
export async function sdkHistory(input) {
  warnings.length = 0;
  const options = {messages:clean(input.messages)};
  if (input.metadata) options.metadataSchema = shapes[input.metadata];
  if (input.data) options.dataSchemas = Object.fromEntries(Object.entries(input.data).map(([name,shape])=>[name,shapes[shape]]));
  if (input.tools) {
    options.tools = Object.fromEntries(input.tools.map(tool=>[tool.name,{inputSchema:shapes[tool.input],...(tool.output ? {outputSchema:shapes[tool.output]} : {})}]));
    options.experimental_refineToolInput = Object.fromEntries(input.tools.filter(tool=>tool.refine).map(tool=>[tool.name,refines[tool.refine]]));
  }
  const checked = await ai.safeValidateUIMessages(options), validated = warnings.splice(0);
  const thrown = await ai.validateUIMessages({...options,messages:clean(input.messages)}).then(data=>({data}),error=>({error}));
  assert.deepEqual(clean(thrown),clean(checked.success ? {data:checked.data} : {error:checked.error}));
  assert.deepEqual(warnings.splice(0),validated);
  if (!checked.success) {
    const error = describe(checked.error), [head,...reason] = error.message.split('\nError message: ');
    return {refused:{ok:false,name:error.name,head,reason:error.cause?.name === 'ZodError' ? 'schema' : reason.join('\nError message: '),value:error.value,context:error.context},validated};
  }
  const convert = {ignoreIncompleteToolCalls:input.ignore};
  if (input.known) convert.tools = Object.fromEntries(input.known.map(name=>[name,input.format && name !== 'plain' ? {toModelOutput:args=>({type:'json',value:args})} : {}]));
  if (input.convertData) convert.convertDataPart = part => part.type === 'data-skip' ? undefined : {type:'text',text:'data',part:clean(part)};
  try { return {ok:true,data:checked.data,validated,model:await ai.convertToModelMessages(input.raw ? input.messages : checked.data,convert),converted:warnings.splice(0)}; }
  catch (error) { return {ok:true,data:checked.data,validated,converted:warnings.splice(0),failed:{...describe(error),name:error.name,message:error.message}}; }
}

export async function testUIHistoryAudit(compareAsync) {
  const previous = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = event => { warnings.push(...event.warnings); };
  try {
    const cases = randomHistories();
    for (let at=0;at<cases.length;at+=1000) await compareAsync('ui-gaps',cases.slice(at,at+1000),sdkHistory);
  } finally { globalThis.AI_SDK_LOG_WARNINGS = previous; }
}
