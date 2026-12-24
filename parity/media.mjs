import * as ai from 'ai';
import * as mocks from 'ai/test';

export async function testMedia(compareAsync) {
  const logging = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  try {
    await compareMedia(compareAsync);
  } finally {
    if (logging === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = logging;
  }
}

async function compareMedia(compareAsync) {
  const cases = [];
  const initial = {timestamp:new Date(0).toISOString(),modelId:'mock-model-id'};
  const metadata={type:'response-metadata',modelId:'specific',headers:{test:'yes'},body:{info:true}};
  const base = [{type:'stream-start',warnings:[{type:'other',message:'test'}]},metadata,
    {type:'raw',rawValue:{a:42}},{type:'error',error:'recoverable'}];
  const finish = {type:'finish',usage:{seconds:4},durationInSeconds:4,providerMetadata:{x:{y:true}}};
  const audio = {type:'audio',id:'a',audio:'AQI=',audioFormat:{type:'pcm',sampleRate:24000}};
  const ops = {
    speech:[ai.experimental_streamSpeech,mocks.Experimental_MockStreamingSpeechModelV4,
      [{...audio,audio:''},{...audio,audio:'',providerMetadata:{x:{}}},audio],finish],
    translate:[ai.streamSpeechTranslation,mocks.Experimental_MockSpeechTranslationModelV4,
      ['source-transcript-delta','source-transcript-partial','source-transcript-final',
       'output-text-delta','output-text-final'].map(type=>({type,text:'x'})),
      {...finish,sourceText:'hi',outputText:'salut'}],
    transcribe:[ai.streamTranscription,mocks.MockTranscriptionModelV4,
      ['transcript-delta','transcript-partial','transcript-final'].map(type=>({type,text:'x'})),
      {...finish,text:'hi',segments:[],language:'en'}],
  };
  for (const [op,[,,chunks,end]] of Object.entries(ops)) {
    for(const parts of [[],[finish],[end],chunks,[...chunks,end],[...base,...chunks,end],
      [...chunks,{type:'finish'}], [...base,finish],...([null,false,{code:503},0,"",["first"]].map(error=>[metadata,{type:"error",error}]))]) cases.push([op,initial,parts]);
  }
  cases.push(['translate',initial,[audio,finish]]);
  for (const error of [null,false,0,'','failed',{code:502},['retry']]) {
    cases.push(['speech',initial,[...base,audio,{type:'error',error}]]);
  }
  await compareAsync('media',cases,async ([op,,parts])=>{
    const [factory,Model] = ops[op];
    const model = new Model({doStream:async()=>({stream:ReadableStream.from(parts)})});
    const result = factory({model,text:'fixture',audio:ReadableStream.from([]),targetLanguage:'en',
      inputAudioFormat:{type:'pcm'},onError:()=>{},_internal:{currentDate:()=>new Date(0)}});
    const events=[];
    try {
      for await (const event of result.fullStream) {
        events.push(event.audio instanceof Uint8Array?{...event,audio:Array.from(event.audio)}:event);
      }
      const summary={};
      for(const key of Object.keys(result)) if (!key.endsWith('Stream')) summary[key]=await result[key];
      return {events,summary};
    } catch (err) {
      return {events,error:err instanceof Error ? {...err,message:err.message} : err};
    }
  });
}
