import {createOpenAI} from '@ai-sdk/openai';

export async function testRealtime(compare,compareAsync) {
  const model=createOpenAI({apiKey:'synthetic'}).experimental_realtime('gpt-realtime');
  const usage={input_tokens:4,output_tokens:3,input_token_details:{cached_tokens:2,audio_tokens:2,
    text_tokens:2,cached_tokens_details:{audio_tokens:1,text_tokens:1}},output_token_details:{audio_tokens:1,text_tokens:2}};
  const types=['session.created','session.updated','input_audio_buffer.speech_started',
    'input_audio_buffer.speech_stopped','input_audio_buffer.committed','conversation.item.added',
    'conversation.item.input_audio_transcription.completed','response.created','response.done',
    ...['output_item','content_part'].flatMap(part=>['added','done'].map(event=>'response.'+part+'.'+event)),
    ...['output_audio','output_audio_transcript','output_text','function_call_arguments'].flatMap(part=>
      ['delta','done'].map(event=>'response.'+part+'.'+event)), 'error','unrecognized'];
  const incoming=types.flatMap(type=>[{type},{type,session:{id:'s'},item:{id:'item'},item_id:'i',
    response:{id:'r',usage,status:'pending'},response_id:'resp',transcript:'Hi',delta:'chunk',text:'Hi',
    previous_item_id:'before',name:'tool',call_id:'c',arguments:'{}',usage,
    error:{message:'failure',code:'test',event_id:'e'}}]);
  incoming.push({type:'conversation.item.input_audio_transcription.completed',usage:{type:'duration',seconds:10}});
  compare('rt-in',incoming,input=>JSON.parse(JSON.stringify(model.parseServerEvent(input))));
  const configs=[{}, {voice:'example',instructions:'hi',outputModalities:['text'],providerOptions:{setting:true}},
    {inputAudioFormat:{type:'pcm',rate:24000},inputAudioTranscription:{language:'en'},turnDetection:{type:'disabled'}},
    {turnDetection:{type:'server-vad',threshold:0.25,silenceDurationMs:2,prefixPaddingMs:1}},
    {turnDetection:{type:'semantic-vad'},tools:[{type:'function',name:'f',parameters:{type:'object'}}]}];
  const events=[...configs.map(config=>({type:'session-update',eventId:'id',config})),
    {type:'response-create',options:{instructions:'Hi',metadata:{a:'x'},modalities:['text']}},
    {type:'response-cancel'},{type:'response-create'},{type:'input-audio-clear'},{type:'input-audio-commit'},
    {type:'input-audio-append',audio:'AQI=',eventId:'append'},
    {type:'conversation-item-truncate',itemId:'id',audioEndMs:12,contentIndex:0},
    ...[{type:'text-message',text:'hey',role:'user'},{type:'function-call-output',callId:'call',output:'test'},
      {type:'audio-message',role:'user',audio:'AQI='}].map(item=>({type:'conversation-item-create',item}))];
  await compareAsync('rt-out',[true,false].flatMap(flag=>events.map(e=>[flag,e])),async ([flag,event])=>{
    const options={intent:flag?'transcription':'conversation'};
    const {url}=await model.getServerWebSocketConfig(options);
    try { return [url,await model.serializeClientEvent(event,options)]; }
    catch(error) {
      const refused=/transcription sessions do not support '(.+)'\.$/.exec(error.message);
      if(!refused) throw error;
      return {unsupported:refused[1]};
    }
  });
}
