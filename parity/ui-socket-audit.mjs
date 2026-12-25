// Random sessions of the WebSocket chat transport: several requests share a
// connection that opens, fails and closes. Random client frames for validation.
import * as ai from 'ai';
import {sdkSocket} from './ui-gaps.mjs';

const random = seed => () => {
  seed = (seed+0x6D2B79F5)|0;
  let t = Math.imul(seed^(seed>>>15),1|seed);
  t = (t+Math.imul(t^(t>>>7),61|t))^t;
  return ((t^(t>>>14))>>>0)/4294967296;
};
const tools = seed => {
  const next = random(seed), pick = list => list[Math.floor(next()*list.length)], chance = odds => next() < odds;
  const maybe = (odds,fields) => chance(odds) ? fields : {}, many = (max,make) => Array.from({length:Math.floor(next()*(max+1))},make);
  const value = () => pick(['x','',0,-1.5,1e21,true,null,[1,{b:null}],{b:1,2:'i',a:[]}]);
  const record = () => Object.fromEntries(many(4,()=>[pick(['a','b','10','2','type','requestId','messageId','é']),value()]));
  const user = id => ({id,role:'user',parts:[{type:'text',text:pick(['Hi','é🌻'])}],...maybe(0.2,{extra:1}),...maybe(0.2,{metadata:value()})});
  return {pick,chance,maybe,many,value,record,user};
};

async function sessionCases(count) {
  const {pick,chance,maybe,many,value,record,user} = tools(61), cases = [];
  const headers = () => pick([()=>Object.fromEntries(many(3,()=>[pick(['X-A','x-a','B','7']),value()])),()=>many(3,()=>[pick(['X-A','x-a','B']),value()]),()=>null])();
  const chat = () => ({...maybe(0.4,{headers:headers()}),...maybe(0.4,{body:pick([record(),record(),null,[1]])}),...maybe(0.3,{metadata:value()}),...maybe(0.3,{messageId:pick(['m','',null])}),
    ...maybe(0.5,{messages:many(2,()=>user('u'))}),...maybe(0.3,{trigger:'regenerate-message'})});
  const change = () => pick([null,{},{...maybe(0.5,{headers:headers()}),...maybe(0.5,{body:pick([record(),null])}),...maybe(0.5,{messages:pick([[user('p')],[],null])})}]);
  for (let n=0;n<count;n++) {
    const ids = [], after = {};
    const target = () => pick(ids.length ? ids : ['z']);
    const request = () => { const id = 'abcdefgh'[ids.length]; if (!id) return []; ids.push(id); after[id] = 0;
      return [{op:chance(0.5) ? 'send' : 'reconnect',id,...maybe(0.4,{chat:chat()}),...maybe(0.25,{prepared:change()})}]; };
    const message = () => {
      const id = target(), frame = {type:pick(['start','chunk','chunk','chunk','chunk','chunk','end','no-active','error']),requestId:chance(0.95) ? 'r-'+id : 'other',...maybe(0.1,{extra:1})};
      if (frame.type === 'chunk') {
        frame.sequence = chance(0.94) ? after[id]++ : pick([0,after[id]+1,-1,'0',null]);
        frame.chunk = chance(0.97) ? pick([{type:'start',messageId:'m'},{type:'text-start',id:'t'},{type:'text-delta',id:'t',delta:'Hi'},{type:'data-x',data:value(),extra:1},{type:'error',errorText:'e'},{type:'finish',more:1}]) : pick([{type:'text-start'},null]);
      }
      if (frame.type === 'error') Object.assign(frame,pick([{},{errorText:'bad'},{errorText:''},...(chance(0.1) ? [{errorText:null}] : [])]));
      if (chance(0.01)) return {op:'message',text:pick(['{','null','{"type":"later","requestId":"r-'+id+'"}','{"type":"later","requestId":"none"}'])};
      return {op:'message',frame};
    };
    const step = () => pick([request,request,()=>[{op:'open'}],()=>[{op:'open'}],()=>[message()],()=>[message(),message()],()=>[message()],()=>[message()],
      ()=>[{op:'abort',id:target(),...maybe(0.5,{reason:pick(['stopped',{name:'Custom',message:'gone'},0])})}],()=>[{op:'cancel',id:target()}],
      ()=>chance(0.5) ? [pick([{op:'error'},{op:'shutdown'},{op:'close',event:pick([{},{code:1000},{code:1006,reason:''},{code:4001,reason:'expired'}])}])] : []])();
    const input = {what:'socket',steps:[...request(),...Array.from({length:18},step).flat()],
      ...maybe(0.4,{client:{...maybe(0.5,{url:pick(['wss://chat.test/a?q=1','http://chat.test/b','ws://chat.test/a#x'])}),...maybe(0.5,{params:{q:pick(['2','é &']),r:'x'}}),...maybe(0.5,{headers:headers()}),...maybe(0.5,{body:record()})}})};
    const steps = [];
    await sdkSocket(input,steps);
    cases.push({...input,steps});
  }
  return cases;
}

function frameCases(count) {
  const {pick,chance,maybe,many,value,record,user} = tools(62);
  return Array.from({length:count},()=>{
    const type = pick(['send','send','send','resume','abort']), text = () => pick(['r','','é']);
    const frame = {type,requestId:text(),...(type === 'abort' && chance(0.7) ? {} : {id:text(),headers:Object.fromEntries(many(3,()=>[pick(['a','B','10','2']),pick(['x',''])])),body:record()}),
      ...(type === 'send' ? {trigger:pick(['submit-message','regenerate-message']),messages:[user('u'),...many(2,()=>chance(0.9) ? user('v') : pick([{},user(5),{...user('w'),role:'other'}]))]} : {}),
      ...maybe(0.3,{messageId:'m'}),...maybe(0.3,{metadata:value()}),...maybe(0.3,{lastSequence:pick([0,3,3,9007199254740991])}),...maybe(0.2,{other:value()})};
    if (chance(0.35)) { const key = pick(Object.keys(frame)); if (chance(0.4)) delete frame[key]; else frame[key] = pick([value(),{a:1},{a:'x'},[],'send',1.5,-1]); }
    return {what:'ws-validate',value:chance(0.98) ? frame : value()};
  });
}

export async function testUISocketAudit(compareAsync) {
  await compareAsync('ui-gaps',await sessionCases(2500),input=>sdkSocket(input));
  await compareAsync('ui-gaps',frameCases(3000),async({value})=>{
    const result = await ai.safeValidateWebSocketChatTransportRequest({value});
    return result.success ? {valid:true,data:result.data} : {valid:false,error:{name:result.error.name,message:result.error.message}};
  });
}
