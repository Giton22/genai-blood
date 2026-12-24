import * as ai from 'ai';

export function testRegistry(compare) {
  const methods = ['languageModel','embeddingModel','imageModel','transcriptionModel','speechModel',
    'rerankingModel','videoModel','decisionModel','extractionModel','files','skills'];
  const model = (provider,modelId)=>({provider,modelId,specificationVersion:'v4',doDecide(){},doExtract(){}});
  const alpha = {specificationVersion:'v4',...Object.fromEntries(methods.map(name=>
    [name,(id=name)=>model('primary',id)]))};
  alpha.languageModel = id=>id==='fast'?model('alias','actual'):model('primary',id);
  const beta = {specificationVersion:'v4'};
  const cases = [':','::','/','🌍'].flatMap(sep=>methods.flatMap((_,i)=>
    ['alpha','alpha'+sep+'fast','alpha'+sep+'one'+sep+'two','alpha'+sep,'missing'+sep+'x',
      'beta','beta'+sep+'fast',sep+'name',''].map(id=>[sep,i,id])));
  for(const create of [ai.createProviderRegistry,ai.experimental_createProviderRegistry]){
    compare('registry',cases,([separator,i,id])=>{
      const registry = create({alpha,beta},{separator});
      try {
        const {provider,modelId} = registry[methods[i]](id);
        return [provider,modelId];
      } catch (error) {
        return {name:error.name,message:error.message,...JSON.parse(JSON.stringify(error))};
      }
    });
  }
}

export async function testWrappers(compareAsync) {
  const cases=['text','stream','embed','image'].flatMap(op=>[true,false].flatMap(direct=>
    [true,false].flatMap(cache=>(direct?[true,false]:[false]).map(override=>[op,direct,cache,override]))));
  await compareAsync('wrap',cases,async ([op,direct,cache,override])=>{
    const method = op==='stream'?'doStream':op==='embed'?'doEmbed':'doGenerate';
    const factory = op==='embed'?'embeddingModel':op==='image'?'imageModel':'languageModel';
    const model = {provider:'raw',modelId:'original',specificationVersion:'v4',[method]:async params=>params};
    const provider = {specificationVersion:'v4',[factory]:()=>model};
    const middleware=['outer','inner'].map(name=>({
      specificationVersion:'v4',overrideModelId:()=>name,overrideProvider:()=>'wrapped',
      transformParams:({model,params})=>({before:(params.before??'')+'/'+model.provider+':'+model.modelId}),
      [method.replace('do','wrap')]:async args=>cache && name==='inner'?'hit':
        {model:args.model.modelId,params:args.params,result:await args[method]()},
    }));
    const wrapper = op==='embed'?ai.wrapEmbeddingModel:op==='image'?ai.wrapImageModel:ai.wrapLanguageModel;
    const wrapped = direct ? wrapper({model,middleware,...(override?{modelId:'override',providerId:'explicit'}:{})})
      :ai.wrapProvider({provider,languageModelMiddleware:middleware,imageModelMiddleware:middleware})[factory]('original');
    return [wrapped.provider,wrapped.modelId,await wrapped[method]({})];
  });
}
