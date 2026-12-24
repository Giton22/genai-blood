import * as mocks from 'ai/test';
import { serve } from '../sdk.mjs';

const response = { timestamp:new Date(0),modelId:'fixture',headers:{} };
const common = {warnings:[],response};
const bytes = Uint8Array.of(0,255,1,2);
export const provider = {
  languageModel:() => new mocks.MockLanguageModelV4({doGenerate: {
    content:[{type:'text',text:'Hi'}], finishReason:{unified:'stop',raw:'stop'},warnings:[],
    usage:{inputTokens:{total:1},outputTokens:{total:1}},
  }}),
  decisionModel:() => new mocks.Experimental_DecisionMockModelV4({
    doDecide:async () => ({answers:{ok:{type:'boolean',probability:1}},warnings:[]})}),
  videoModel:() => new mocks.MockVideoModelV4({
    doGenerate:async () => ({...common,videos:[{type:'binary',data:bytes,mediaType:'video/mp4'}]})}),
  embeddingModel:() => new mocks.MockEmbeddingModelV4({
    doEmbed: async ({values}) => ({embeddings: values.map(s => [s.length,1]),warnings:[]})}),
  rerankingModel:() => new mocks.MockRerankingModelV4({
    doRerank:async () => ({...common,ranking:[{index:1,relevanceScore:0.75}]})}),
  imageModel:() => new mocks.MockImageModelV4({
    doGenerate:async () => ({...common,images:[bytes]})}),
  speechModel:() => new mocks.MockSpeechModelV4({
    doGenerate:async () => ({...common,audio:bytes})}),
  transcriptionModel:() => new mocks.MockTranscriptionModelV4({
    doGenerate:async () => ({...common,text:'transcript',segments:[]})}),
  speechTranslationModel:() => new mocks.Experimental_MockSpeechTranslationModelV4({
    doStream:async () => ({stream:mocks.convertArrayToReadableStream([
      {type:'stream-start',warnings:[]},{type:'finish',outputText:'bonjour',inputText:'hello'}])})}),
  files:() => ({uploadFile:async ({filename,mediaType,data}) => ({
    filename,mediaType,providerReference:{fixture:'file1'},byteSize:data.data.length})}),
  skills:() => ({uploadSkill:async ({files}) => ({id:'skill1',path:files[0].path})}),
};
export const catalog = new Map([['fixture',provider]]);
