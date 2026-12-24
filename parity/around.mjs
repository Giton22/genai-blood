import * as ai from 'ai';

const method = op=>op==='stream'?'doStream':op==='embed'?'doEmbed':'doGenerate';
const failure = new Error('test backend failure');

async function run({op,fail,rules}) {
  let calls=0;
  const language = op==='text'||op==='stream';
  const operations = language?['text','stream']:[op];
  const model = {provider:'raw',specificationVersion:'v4',modelId:rules.at(-1)};
  for(const name of operations) {
    model[method(name)]=async params=>{
      calls++;
      if(fail===name) throw failure;
      return {op:name,params,calls};
    };
  }
  const middleware = rules.map((rule,i)=>{
    const hook = {
      specificationVersion:'v4',
      overrideModelId:()=>rules[i-1]??'visible',
      transformParams:({type,params,model})=>({...params,
        path:params.path+'/'+model.modelId+'@'+(language?(type==='generate'?'text':'stream'):op)}),
    };
    for(const name of operations) {
      hook[method(name).replace('do','wrap')] = async args=>{
        const invoke = args[method(name)];
        if(rule==='skip') return 'hit';
        if(rule==='switch') return name==='text'?args.doStream():args.doGenerate();
        if(rule==='twice') return [await invoke(),await invoke()];
        if(rule==='catch') {
          try { return await invoke(); }
          catch(error) { if(error===failure) return 'recovered'; throw error; }
        }
        return {model:args.model.modelId,params:args.params,result:await invoke()};
      };
    }
    return hook;
  });
  const wrap=language?ai.wrapLanguageModel:op==='embed'?ai.wrapEmbeddingModel:ai.wrapImageModel;
  let result;
  try { result=await wrap({model,middleware})[method(op)]({fail,path:''}); }
  catch(error) { if(error!==failure) throw error; result='failed'; }
  return {result,calls};
}

export async function testAround(compare) {
  const cases=[];
  for(const op of ['text','stream','embed','image']) {
    const language=op==='text'||op==='stream';
    const choices=['pass','twice','catch','skip',...(language?['switch']:[])];
    for(const first of choices) for(const second of choices) {
      for(const fail of language?['','text','stream']:['',op]) {
        cases.push({op,fail,rules:['pass',first,second,'pass']});
        cases.push({op,fail,rules:[first,second]});
      }
    }
  }
  await compare('around',cases,run);
}
