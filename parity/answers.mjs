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
  await compareAsync('answers',cases,async ({mode,fields,answers,supported,rounding})=>{
    const handler=async()=>({answers,rounding,warnings:[]});
    const model = mode==='extract'?
      new mocks.Experimental_ExtractionMockModelV4({supportedFieldTypes:supported,doExtract:handler}):
      new mocks.Experimental_DecisionMockModelV4({supportedQuestionTypes:supported,doDecide:handler});
    try {
      return (await ai['experimental_'+mode]({model,state:'Ada',[mode==='extract'?'fields':'questions']:fields})).answers;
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
