import { openai } from '@ai-sdk/openai';
import { anthropic } from '@ai-sdk/anthropic';
import { google } from '@ai-sdk/google';
import { cohere } from '@ai-sdk/cohere';
import { xai } from '@ai-sdk/xai';
import { groq } from '@ai-sdk/groq';
import { mistral } from '@ai-sdk/mistral';
import { createGateway } from '@ai-sdk/gateway';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';

export const providers = new Map(Object.entries({
  openai, anthropic, google, cohere, xai, groq, mistral,
  gateway: createGateway({apiKey: process.env.AI_GATEWAY_API_KEY}),
}));
if (process.env.COMPATIBLE_BASE_URL) {
  const url = new URL(process.env.COMPATIBLE_BASE_URL);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      (url.protocol === 'http:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname))) {
    throw new TypeError('Invalid compatible endpoint');
  }
  providers.set('compatible',createOpenAICompatible({name:'compatible',
    baseURL:url.href.replace(/\/$/,''),apiKey:process.env.COMPATIBLE_API_KEY}));
}
