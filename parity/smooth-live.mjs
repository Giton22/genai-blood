import * as ai from 'ai';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';

const modes = {
  word:'word', line:'line', punctuation:/[!?]/g, emptyMatch:/(?:)/g,
  scalar:text=>Array.from(text)[0], empty:()=>'', invalid:()=>'invalid',
  segment:new Intl.Segmenter('ja',{granularity:'grapheme'}),
};

export async function paced({chunks,mode,delayInMs,hideAt}) {
  const events = ['pace'];
  let now = 0;
  const previous = Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:{
    get visibilityState() { return now >= hideAt ? 'hidden' : 'visible'; },
  }});
  const chunking = modes[mode];
  if (chunking instanceof RegExp) chunking.lastIndex = 3;
  try {
    const transform = ai.smoothStream({chunking,delayInMs,_internal:{
      async delay(ms) { await tick(); now += ms ?? 0; },
    }})({tools:{}});
    for await (const part of ReadableStream.from(chunks).pipeThrough(transform)) {
      events.push(['write',[now,part]]);
    }
  } catch (error) {
    events.push(['error',{name:error.name,message:error.message}]);
  } finally {
    if (previous) Object.defineProperty(globalThis,'document',previous);
    else delete globalThis.document;
  }
  if (chunking instanceof RegExp) assert.equal(chunking.lastIndex,3);
  events.push(['time',now]);
  return events;
}

export async function testPacing(compareAsync) {
  const cases = [];
  const delta = (text,id='a',type='text-delta')=>({type,id,text});
  const tagged = text=>({...delta(text),providerMetadata:{vendor:{key:42}}});
  const finish = {type:'finish'};
  const ping = {type:'ping'};
  for (const mode of [undefined,'word','line','scalar','segment','punctuation']) {
    for (const schedule of [{},{delayInMs:null},{delayInMs:0},{delayInMs:7},{hideAt:0},{hideAt:10}]) {
      for (const chunks of [
        [], [delta('')], [delta('trailing')], [delta('a b c d '),finish],
        [delta('hi!🌍 ?\n中\n\n'),delta('あいう! 中'),finish],
        [delta('one '),ping,delta('two'),delta('three','b'),finish],
        [delta('  a\u00a0 b\ufeffc\u3000\t!'),delta('x\r\n'),finish],
        [delta('a'),delta('b','a','reasoning-delta'),delta('c','a','reasoning-delta'),finish],
        [delta('a b '),delta('abc\n?','b','reasoning-delta'),ping,delta('!\n'),finish],
        [delta('one'),tagged('two three '),delta('data'),finish],
        [delta('abc'),tagged(''),tagged('a !b'),ping,tagged('c'),finish],
        [delta('one'),{...delta('two '),providerMetadata:null},delta('four'),finish],
        [tagged('a b '),tagged('a b '),ping,finish],
        [delta('a'),{type:'tool-call',input:{x:1}},delta('b'),{type:'error',error:'bad'}],
      ]) cases.push({mode,chunks,...schedule});
    }
  }
  for (const mode of ['empty','invalid','emptyMatch']) {
    for (const text of ['','hello','🌺\n']) cases.push({mode,chunks:[delta(text)]});
  }
  for (const text of ['👨‍👩‍👦‍👦🇺🇸🇯🇵é','हिन्दी','👍🏽x','각각','a\r\nb']) {
    cases.push({mode:'segment',chunks:[delta(text),finish]});
  }
  const spaces = ['\t','\n','\v','\f','\r',' ','\u00a0','\u1680','\u2000','\u2001','\u2002',
    '\u2003','\u2004','\u2005','\u2006','\u2007','\u2008','\u2009','\u200a','\u2028','\u2029',
    '\u202f','\u205f','\u3000','\ufeff','\u180e','\u200b','\u200c','\u200d','\u2060','\u0301'];
  for (const w of spaces) {
    cases.push({mode:'word',chunks:[delta('a'+w+'b'+w),delta('c')],delayInMs:null});
    cases.push({mode:'line',chunks:[delta('a'+w+'b\n'+w+'\nc')],delayInMs:null});
  }
  for (const chunks of [
    [delta(''),delta(' '),delta('a '),delta('b'),finish],
    [ping,delta('a'),ping,delta(' b '),ping,finish],
    [delta('a','a','reasoning-delta'),delta('b','a','reasoning-delta'),delta('c','b','text-delta'),finish],
    [delta('a'),{...delta(' b'),providerMetadata:{a:1}},delta('c'),{...delta(' '),providerMetadata:{b:2}},delta('d'),finish],
    [delta('a'),{...delta(''),providerMetadata:{a:1}},delta('b'),finish],
    [{...delta('a'),providerMetadata:{z:1}},{...delta('b'),providerMetadata:null},finish],
    [{type:'tool-call',input:{x:1}},delta('a '),{type:'error',error:'bad'},delta('b')],
    [delta('\ud83d\ude00\ud83d\ude00 '),delta('\u200d'),delta('\u0301a '),finish],
  ]) {
    for (const mode of ['word','line','scalar','segment','punctuation']) {
      cases.push({mode,chunks,delayInMs:null});
    }
  }
  await compareAsync('smooth-live',cases,paced);
  const vectors = JSON.parse(readFileSync(new URL('./graphemes.json',import.meta.url),'utf8'));
  assert.equal(vectors.length,766);
  await compareAsync('smooth-live',vectors.map(expected => ({
    mode:'segment',chunks:[delta(expected.join(''))], delayInMs:null,expected,
  })), async input => {
    const trace = await paced(input);
    assert.deepEqual(trace.slice(1,-1).map(event=>event[1][1].text),input.expected);
    return trace;
  });
}
