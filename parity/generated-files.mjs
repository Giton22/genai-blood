import {DefaultGeneratedFile} from 'ai';

function fileTrace({data,source,mediaType,providerMetadata,operations}) {
  if(source==='bytes')data=Uint8Array.from(data);
  if(source==='buffer')data=Uint8Array.from(data).buffer;
  if(source==='view')data=Uint8Array.from([42,...data,43]).subarray(1,-1);
  const file=new DefaultGeneratedFile({data,mediaType,providerMetadata});
  return operations.map(op=>{
    try {
      if(op==='base64')return file.base64;
      if(op==='bytes')return Array.from(file.uint8Array);
      if(op==='text')return file.text;
      if(op==='mutate'){file.uint8Array[0]=65;return null}
      return JSON.parse(JSON.stringify(file));
    } catch({name,message,code}) {return {name,message,code}}
  });
}

export function testGeneratedFiles(compare){
  const cases=[];
  const samples=[[],[0],[255],[0,255,1],[239,187,191],[239,187,191,239,187,191,97],
    [195,169,240,159,140,142],[194],[226,130],[240,159,140],[225,128,65],
    [194,255,224,128,128],[237,160,128],[244,144,128,128],[65,0,66],
    ...Array.from({length:256},(_,i)=>[i,(i*17)%256,128+i%64,90])];
  for(const [i,bytes] of samples.entries()){
    for(const source of ['bytes','buffer','view','base64']){
      const data=source==='base64'?Buffer.from(bytes).toString('base64'):bytes;
      const mediaType=['','image/svg+xml','application/octet-stream','text/plain'][i%4];
      const providerMetadata=i%2?{example:{index:i,empty:null,flags:[true,false]}}:undefined;
      const order=i<15?['base64','text','mutate','bytes']:['bytes','text','base64'];
      for(let j=0;j<(i<15?order.length:1);j++){
        const steps=order.slice(j).concat(order.slice(0,j));
        cases.push({data,source,mediaType,providerMetadata,
          operations:['json',...steps.flatMap(op=>[op,'json']),'mutate','text','base64','bytes','json']});
      }
    }
  }
  const encoded=['-__','_g==','+/-_','\fYWJj \r\n','\u000bYQ==','\u00a0AA','ü','雪','☀️',
    'YQ= =','A#','abc=d','A=BC','x ===','/w','//','AB==','A\0A','YQ,','a:b','data:;base64,YQ=='];
  for(let n=0;n<10;n++) for(let padding=0;padding<5;padding++) for(const gap of ['',' \n\t','\f']){
    encoded.push(('x'.repeat(n)+'='.repeat(padding)).split('').join(gap));
  }
  for(const data of encoded) cases.push({data,mediaType:'text/plain',
    operations:['json','base64','text','json','bytes','mutate','base64','text','json']});
  compare('generated-file',cases,fileTrace);
}
