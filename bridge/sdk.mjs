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

function media(file) {
  return {mediaType:file.mediaType, data:Buffer.from(file.uint8Array).toString('base64')};
}

export async function execute(request, catalog, signal) {
  const {provider, model, input, operation, providerOptions = {}} = request;
  const api = catalog.get(provider);
  if (!api) throw new Unsupported(provider);
  const target = factory => modelFor(api,factory,model);
  const options = {providerOptions, maxRetries:0, abortSignal:signal};
  switch (operation) {
    case 'text': {
      const result = await ai.generateText({...options,model:target('languageModel'),
        messages:input.messages,system:input.system,maxOutputTokens:input.maxOutputTokens});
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
      const file = await ai.uploadFile({api,data:Buffer.from(input.data,'base64'),
        filename:input.filename,mediaType:input.mediaType,providerOptions,abortSignal:signal});
      return {providerReference:file.providerReference,mediaType:file.mediaType,
        filename:file.filename,byteSize:file.byteSize};
    }
    case 'skill':
      if (!api.skills) throw new Unsupported('skills');
      return ai.uploadSkill({api,displayTitle:input.displayTitle,providerOptions,
        files:input.files.map(({path,data}) => ({path,data:Buffer.from(data,'base64')}))});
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
