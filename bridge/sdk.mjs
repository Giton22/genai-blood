import WebSocket from 'ws';
import * as ai from 'ai';

export class Unsupported extends Error {}

export function modelFor(provider, factory, id) {
  if (!provider || typeof provider[factory] !== 'function') throw new Unsupported(factory);
  try { return provider[factory](id); }
  catch (error) {
    if (ai.NoSuchModelError.isInstance(error)) throw new Unsupported(factory);
    throw error;
  }
}

const factories = {
  text:'languageModel', embed:'embeddingModel', rerank:'rerankingModel', image:'imageModel',
  speech:'speechModel', transcribe:'transcriptionModel', translate:'speechTranslationModel',
  file:'files', skill:'skills', decision:'decisionModel', evaluation:'evaluationModel',
  extraction:'extractionModel', realtime:'experimental_realtime', video:'videoModel',
  batch:'experimental_batch',
};

// A factory can exist even when it throws NoSuchModelError. This only tests
// local construction. It cannot certify account access or server support.
export function capabilities(provider, id) {
  const available = [];
  for (const [operation,factory] of Object.entries(factories)) {
    try {
      if (modelFor(provider,factory,id)) available.push(operation);
    } catch (e) {
      if (!(e instanceof Unsupported) && !ai.UnsupportedFunctionalityError.isInstance(e)) throw e;
    }
  }
  return available;
}

// Serialized tools carry plain JSON schemas.
function resolvedTools(tools) {
  return Object.fromEntries(Object.entries(tools).map(([name,tool]) =>
    [name,tool.inputSchema == null ? tool : {...tool,inputSchema:ai.jsonSchema(tool.inputSchema)}]));
}

function media(file) {
  return {mediaType:file.mediaType, data:Buffer.from(file.uint8Array).toString('base64')};
}

// Long-lived callers can retain the official session and consume events as they arrive.
export async function openRealtime(provider, model, input, signal) {
  return ai.experimental_connectRealtime({
    model:modelFor(provider,'experimental_realtime',model), webSocket:WebSocket,
    sessionConfig:input.sessionConfig, intent:input.intent, abortSignal:signal,
  });
}

async function realtimeExchange(provider,model,input,signal) {
  if (!input.until || !Array.isArray(input.events)) throw new RangeError();
  const connection = await openRealtime(provider,model,input,signal);
  try {
    for (const event of input.events) await connection.send(event);
    const events = [];
    for await (const event of connection.events) {
      events.push(event);
      if (event.type === input.until) return events;
      if (events.length >= 1024) throw new RangeError();
    }
    throw new Error('incomplete session');
  } finally { await connection.close(); }
}

export async function execute(request, catalog, signal) {
  const {provider, model, input, operation, providerOptions = {}} = request;
  const api = catalog.get(provider);
  if (!api) throw new Unsupported(provider);
  const target = factory => modelFor(api,factory,model);
  const options = {providerOptions, maxRetries:0, abortSignal:signal};
  switch (operation) {
    case 'capabilities': return capabilities(api,model);
    case 'text': {
      const result = await ai.generateText({...options,model:target('languageModel'),
        messages:input.messages,system:input.system,maxOutputTokens:input.maxOutputTokens,
        temperature:input.temperature,topP:input.topP,topK:input.topK,seed:input.seed,
        presencePenalty:input.presencePenalty,frequencyPenalty:input.frequencyPenalty,
        stopSequences:input.stopSequences});
      return {text:result.text, finishReason:result.finishReason, usage:result.totalUsage};
    }
    case 'embed':
      return (await ai.embedMany({...options,model:target('embeddingModel'),
        values:input.values})).embeddings;
    case 'rerank': {
      const result = await ai.rerank({...options,model:target('rerankingModel'),
        query:input.query,documents:input.documents,topN:input.topN});
      return result.ranking.map(r => ({index:r.originalIndex, score:r.score}));
    }
    case 'image':
      return media((await ai.generateImage({...options,model:target('imageModel'),
        prompt:input.prompt})).image);
    case 'speech':
      return media((await ai.generateSpeech({...options,model:target('speechModel'),
        text:input.text,voice:input.voice})).audio);
    case 'transcribe':
      return (await ai.transcribe({...options,model:target('transcriptionModel'),
        audio:Buffer.from(input.data,'base64')})).text;
    case 'translate': {
      const audio = new ReadableStream({start(controller) {
        controller.enqueue(Buffer.from(input.data,'base64'));
        controller.close();
      }});
      const [type,rate] = input.mediaType.split(';rate=');
      const translation = ai.streamSpeechTranslation({...options,
        model:target('speechTranslationModel'),audio,
        inputAudioFormat:{type,...(rate ? {rate:Number(rate)} : {})},
        targetLanguage:input.targetLanguage});
      return await translation.translationText;
    }
    case 'file': {
      if (!api.files) throw new Unsupported('files');
      return ai.uploadFile({api,data:Buffer.from(input.data,'base64'),
        filename:input.filename,mediaType:input.mediaType,providerOptions,abortSignal:signal});
    }
    case 'skill':
      if (!api.skills) throw new Unsupported('skills');
      return ai.uploadSkill({api,displayTitle:input.displayTitle,providerOptions,
        files:input.files.map(({path,data}) => ({path,data:Buffer.from(data,'base64')}))});
    case 'decision':
    case 'evaluation': {
      const evaluate = operation === 'decision' ? ai.experimental_decide : ai.experimental_evaluate;
      const result = await evaluate({...options,model:target(operation === 'decision' ?
        'decisionModel':'evaluationModel'),state:input.state,questions:input.questions,
        maxOutputTokens:input.maxOutputTokens,reasoning:input.reasoning});
      return {answers:result.answers,usage:result.usage,warnings:result.warnings,
        ...(result.rounding != null && {rounding:result.rounding}),
        ...(result.providerMetadata != null && {providerMetadata:result.providerMetadata})};
    }
    case 'extraction': {
      const result = await ai.experimental_extract({...options,model:target('extractionModel'),
        state:input.state,fields:input.fields,referenceDate:input.referenceDate,
        maxOutputTokens:input.maxOutputTokens,reasoning:input.reasoning});
      return {answers:result.answers,usage:result.usage,warnings:result.warnings,
        ...(result.providerMetadata != null && {providerMetadata:result.providerMetadata})};
    }
    case 'video':
      return media((await ai.experimental_generateVideo({...options,model:target('videoModel'),
        prompt:input.prompt,duration:input.duration,generateAudio:input.generateAudio,
        frameImages:input.frameImages ?? undefined,inputReferences:input.inputReferences ?? undefined})).video);
    case 'video-start':
      return ai.experimental_startVideo({...options,model:target('videoModel'),
        prompt:input.prompt,duration:input.duration,generateAudio:input.generateAudio,
        frameImages:input.frameImages ?? undefined,inputReferences:input.inputReferences ?? undefined});
    case 'video-status':
      return ai.experimental_getVideoStatus(target('videoModel'),{...options,operation:input.operation});
    case 'realtime':
      return realtimeExchange(api,model,input,signal);
    case 'batch-start':
      return ai.experimental_startBatch({...options,provider:api,webhookUrl:input.webhookUrl ?? undefined,
        requests:input.requests.map(request => request.tools == null ? request : {...request,tools:resolvedTools(request.tools)})});
    case 'batch-status':
      return ai.experimental_getBatchStatus({...options,provider:api,batch:input.batch});
    case 'batch-cancel':
      return ai.experimental_cancelBatch({...options,provider:api,batch:input.batch});
    case 'batch-list':
      return ai.experimental_listBatches({...options,provider:api,limit:input.limit,cursor:input.cursor});
    case 'batch-results': {
      const rows = [];
      const results = ai.experimental_getBatchResults({...options,provider:api,batch:input.batch});
      for await (const item of results) {
        if (rows.length >= 10000) throw new RangeError();
        rows.push(item);
      }
      return rows;
    }
    case 'gateway-models':
      if (!api.getAvailableModels) throw new Unsupported(operation);
      return api.getAvailableModels();
    default: throw new Unsupported(operation);
  }
}

export async function serve(catalog) {
  try {
    let source = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) {
      source += chunk;
      if (source.length > 36 * 1024 * 1024) throw new RangeError();
    }
    const result = await execute(JSON.parse(source),catalog,AbortSignal.timeout(170000));
    const reply = JSON.stringify(result);
    if (!reply || reply.length > 64 * 1024 * 1024) throw new RangeError();
    process.stdout.write(reply);
  } catch (e) {
    // Don't print request payloads, headers or SDK errors containing private data.
    process.exitCode = e instanceof Unsupported || ai.UnsupportedFunctionalityError.isInstance(e) ?
      2 : e instanceof SyntaxError || e instanceof RangeError ? 3 : 1;
  }
}
