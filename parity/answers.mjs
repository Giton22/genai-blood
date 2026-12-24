import * as ai from 'ai';
import * as mocks from 'ai/test';
export async function testAnswers(compareAsync) {
  const cases=[];
  for(const mode of ['decide','evaluate','extract']) {
    const extract=mode==='extract';
    const type=extract?'text':'boolean';
    const one={type,instructions:'Question?'};
    const valid=extract?{type,value:'Ada'}:{type,probability:0.75};
    const refusal={type:'refusal'};
    for(const entries of [[valid],[valid,valid],[refusal],[valid,refusal],[refusal,refusal],[refusal,valid,refusal],
      [extract?{type,value:''}:{type,probability:0}], [extract?{type,value:0}:{type,probability:2}]]) {
      const fields=Object.fromEntries(entries.map((_,i)=>['id'+i,one]));
      const answers=Object.fromEntries(entries.map((answer,i)=>['id'+i,answer]).reverse());
      for (const supported of [[type],[]]) cases.push({mode,fields,answers,supported});
    }
  }
  decisions(cases);
  extractions(cases);
  await compareAsync('answers',cases,async ({mode,fields,answers,supported,rounding,state="Ada",referenceDate})=>{
    const handler=async()=>({answers,rounding,warnings:[]});
    const model = mode==='extract'?
      new mocks.Experimental_ExtractionMockModelV4({supportedFieldTypes:supported,doExtract:handler}):
      new mocks.Experimental_DecisionMockModelV4({supportedQuestionTypes:supported,doDecide:handler});
    try {
      return (await ai['experimental_'+mode]({model,state,referenceDate,[mode==='extract'?'fields':'questions']:fields})).answers;
    } catch (error) {
      return {...error,message:error.message};
    }
  });
}

function decisions(cases) {
  for(const mode of ['decide','evaluate']) {
    const supported=['choice','score','boolean','box'];
    const choice={type:'choice',criteria:{cat:'Cat',dog:'Dog'}};
    const score={type:'score',criteria:['bad','fair','good']};
    const flag={type:'boolean',instructions:'Valid?'};
    const box={type:'box',instructions:'Find it'};
    const add=(field,value,rounding)=>cases.push({mode,fields:{q:field},answers:{q:value},supported,rounding});
    for(const field of [{type:'boolean'},{type:'boolean',criteria:{true:null}},{...flag,criteria:{maybe:'yes'}},
      {type:'boolean',criteria:{true:'Yes'}},{type:'choice',criteria:{}},{type:'score',criteria:[]}]) {
      add(field,{type:'boolean',probability:1});
    }
    const fields={q:flag};
    for(const answers of [null,{},[],{other:null},{q:null},{q:{type:'score'}},{q:{type:'refusal'},other:{}}]) {
      cases.push({mode,fields,answers,supported});
    }
    cases.push({mode,fields:{},answers:{},supported},
      {mode,fields:{a:score,b:{type:'boolean'}},answers:{},supported:[]},
      {mode,fields:{a:flag,b:flag},answers:{a:{type:'refusal'},b:null},supported});
    for(const probability of [null,true,-0.00001,0,0.5,1,1.1,'0']) add(flag,{type:'boolean',probability});
    for(const decimals of [null,'1',false,-1,0,0.5,3,15,16]) {
      for(const key of ['probabilityDecimals','scoreDecimals']) add(flag,{type:'boolean',probability:1},{[key]:decimals});
    }
    for(const edges of [{},{left:0,top:0,right:1,bottom:1},{left:0,top:0,right:0,bottom:1},
      {left:0,top:0.6,right:1,bottom:0.5},{left:-1,top:0,right:1,bottom:1},{left:0,top:0,right:1,bottom:1,extra:0}]) {
      add(box,{type:'box',box:edges});
    }
    for(const rounding of [undefined,{probabilityDecimals:2},{scoreDecimals:1},{probabilityDecimals:0,scoreDecimals:0}]) {
      for(const probabilities of [undefined,null,[],{cat:1},{cat:1,dog:null},{cat:0,dog:0},{cat:0.5,dog:0.5},
        {cat:0.4999999,dog:0.5000001},{cat:0.49,dog:0.5},{cat:0.3,dog:0.7},{cat:1,dog:0,rat:0}]) {
        for(const selected of [null,'cat','dog','__proto__']) add(choice,{type:'choice',choice:selected,probabilities},rounding);
      }
      for(const probabilities of [undefined,null,[],[1,0,0],{0:0,1:1,2:0},{0:0.33,1:0.33,2:0.33},{0:0.5,1:0,2:0.5},
        {0:0.12,1:0.69,2:0.19},{0:0,1:0,2:1},{0:1,1:-1,2:1}]) {
        for(const value of [null,-0.1,0,1,1.05,1.07,2,2.1]) add(score,{type:'score',score:value,probabilities},rounding);
      }
    }
  }
}

function extractions(cases) {
  const supported=['text','number','date','time','datetime','duration','list'];
  const mode='extract';
  const base={mode,supported};
  const add=(field,value,extra={},settings={})=>{
    if(typeof field==='string') field={type:field};
    cases.push({...base,fields:{x:field},answers:{x:{type:field.type,value,...extra}},...settings});
  };
  const dates=['2026-03-01','2026-13-01','2026-00-01','2026-11-31','2024-02-29','2023-02-29',
    '1900-02-29','2000-02-29','0000-02-29','0001-01-00','0012-03-1','2026/01/01','2026-03-01Z','😀','1'];
  const times=['00:00','00:30:45','23:59:59','24:00','00:60:00','00:00:60','01:02:03.123','12:34Z','12:01+23:00','12:01:-1'];
  const datetimes=[...times.map(t=>'2024-01-01T'+t),...dates.map(d=>d+'T15:00:25Z'),
    ...['.1','.123456789Z','.1234567890Z','.+00:00','+03:30','-21:30','+24:00','-00:60','Z+01:00','z','\n'].map(t=>'2024-03-20T14:01:02'+t)];
  for(const [kind,examples] of Object.entries({date:dates,time:times,datetime:datetimes,text:['Ada','😀',' ',['text'],{}]})) {
    for(const value of [...examples,null,1,false,'',[]]) {
      add(kind,value);
      add(kind,null,{guess:value});
      if(kind==='date'||kind==='text') add({type:'list',items:kind},[value]);
    }
  }
  for(const referenceDate of [...dates,'']) add('text',null,{}, {referenceDate});
  for(const decimals of [undefined,0,1,2,6,-1,7,0.5,'1',null]) {
    for(const [type,items] of [['number'],['duration'],['list','number']]) {
      for(const integer of [true,false]) for(const value of [0,null,'1',-1,-1.25,1.1,1.005,0.3,1e-6,1e-7,1.234567,0.1+0.2]) {
        add({type,items,integer,decimals},items?[value]:value);
      }
    }
  }
  for(const unit of [null,'','days','minutes','seconds','weeks','hours','months','years','ms']) add({type:'duration',unit},1);
  for(const items of ['text','date','number','duration','datetime',null]) add({type:'list',items},null);
  const list={type:'list',items:'text'};
  for(const value of [null,'',[],['abc'],['a','b'],'a']) {
    for(const items of [null,{},[],[null],[{}],[{confidence:-0.1}],[{},{}]]) add(list,value,{items});
  }
  for(const p of [null,false,0,0.1,1,1.1,'1']) for(const name of ['confidence','pNull']) add('text','ok',{[name]:p});
  const state=[{type:'text',text:'🌸a'},{type:'json',value:{x:1}},{type:'file',data:'AAE=',mediaType:'application/octet-stream'}];
  for(const part of [-1,0,0.5,1,2,3]) {
    for(const source of [{type:'file',part},{type:'unknown',part},null,
      ...[[0,3],[0,4],[-1,1],[0.5,1],[1,1],[2,3],[1,2],[0,1.5]].map(([start,end])=>({type:'text',part,start,end}))]) {
      add('text','x',{source},{state});
      add(list,['x'],{items:[{source}]},{state});
    }
  }
  for(const state of ['hello','😀',{key:'text'},[]]) add('text','x',{source:{type:'text',part:0,start:0,end:2}},{state});
  for(const answers of [null,{},[],{x:null},{x:{type:'wrong'}},{x:{type:'text'}},{x:{type:'text',value:''},y:null}]) {
    cases.push({...base,fields:{x:{type:'text'}},answers});
  }
  cases.push({...base,fields:{},answers:{}});
}
