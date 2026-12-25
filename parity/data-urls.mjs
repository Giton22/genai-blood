import {readFileSync} from 'node:fs';
import {getTextFromDataUrl} from 'ai';

const labels=JSON.parse(readFileSync(new URL('./encoding-labels.json',import.meta.url)));
const multi=['gbk','gb18030','big5','euc-kr','euc-jp','shift_jis','iso-2022-jp'];
const url=(label,bytes)=>'data:text/plain;charset='+label+';base64,'+Buffer.from(bytes).toString('base64');
const reference=input=>{
  try{return getTextFromDataUrl(input)}
  catch({name,message,parameter,value}){return {name,message,parameter,value}}
};

export function testDataUrls(compare){
  const formats=[];
  for(const header of ['','invalid','data','data:','data:;base64','data:;x:y','data;a:b','a:b:c',
      'data:text/plain','data:text/plain;base64','data:image/png;CHARSET=UTF8;BASE64',
      'data:text/plain; charset = "utf-8"','data:;charset=utf8 extra','data:;charset=utf8=',
      'data:;charset="utf-8"extra','data:;charset=" utf8 "','data:;charset="\u00a0utf8"',
      'data:;charset=;charset=utf8','data:;charset=unknown;charset=utf8','data:;charset=""',
      'data:;charset="utf8','data:;nocharset=utf-8','data:;charset="utf;8"','data:;charset=',
      'data:;\ufeffChaRseT\u2003=\tutf-8 ','charset=utf8:foo','data:;charset=utf-7',
      'data:;charset=windows-1252','data:;charset=unicodefffe','data:;charset=\u3000utf8',
      'data:;charset','data:;charset ','data:;charsetx=utf-16','data:;charsetxutf-16','data:;charset xutf-16;charset=utf-16be','data:;charset utf-16','data:;charset;charset=utf-16','data:;charset=utf16','data:;charset=iso-8859-1','data:;charset=iso_8859-1:1987']){
    formats.push(header);
    for(const payload of ['','A','AA','AA=','AB==','AA===','YQ,###','YQ=\f=','YQ\v==','YQ==,',
        'Y Q =  =','-__','_g==','8J+Mjg==','77u/YWJj','/w==','gJ+Apw==','***','é','\0']){
      formats.push(header+','+payload);
    }
  }
  compare('data-url-checked',formats,reference);
  const bytes=Array.from({length:256},(_,i)=>i);
  const cases=[];
  for(const [name,names] of Object.entries(labels)){
    if(multi.includes(name))continue;
    for(const alias of names){
      cases.push(url(alias,bytes),url('" '+alias.toUpperCase()+' "',[0,255,194,163,227,129,130]));
    }
  }
  for(const charset of ['utf-8','utf-16','utf-16be']){
    for(const sequence of [[0xff,0xfe],[0xfe,0xff],[239,187,191],[0xd8,0],[0xd8,0,1],[0,216,1],
        [0xd8,0,4,65],[0xdc,0,0x34,65],[0xd8,0,0xdc,0],[0x3c,0xd8,14,0xdf],[237,160,128]]){
      cases.push(url(charset,sequence));
    }
    for(let i=0;i<256;i++){
      const sample=Array.from({length:i%29},(_,j)=>(i*31+j*113+(j%3)*49)%256);
      cases.push(url(charset,sample));
    }
  }
  compare('data-url-checked',cases,reference);

  for(const name of multi.filter(n=>n!=='iso-2022-jp')){
    const examples=[];
    for(const alias of labels[name])examples.push(url(alias,bytes),url('" '+alias.toUpperCase()+' "',[0,255,194,163,227,129,130]));
    for(let i=0;i<256;i++){
      // Walk every byte pair with ASCII separators to end pending characters.
      examples.push(url(name,bytes.flatMap(j=>[i,j,0,65])));
      examples.push(url(name,[i]));
      const random=Array.from({length:73},(_,j)=>(i*31+j*113+(j%3)*49)%256);
      examples.push(url(name,random));
    }
    if(name==='gb18030'||name==='gbk'){
      const pointers=[0,1,39418,39419,39420,188999,189000,1237575,1237576,1587599];
      for(let i=0;i<1587600;i+=2017)pointers.push(i);
      for(const i of pointers)examples.push(url(name,[129+Math.floor(i/12600),48+Math.floor(i/1260)%10,129+Math.floor(i/10)%126,48+i%10]));
      for(const tail of [[],[129],[254],[65],[255],[129,65],[254,128],[128,49],[129,57,129,48]]){
        examples.push(url(name,[129,48,...tail]));
      }
    }
    if(name==='euc-jp')for(let i=161;i<=254;i++){
      examples.push(url(name,bytes.flatMap(j=>[143,i,j,0,65])),url(name,[143,i]));
    }
    compare('data-url-checked',examples,reference);
  }

  const jp=[];
  const esc=seq=>[27,...Buffer.from(seq)];
  const shifts=['(B','(H','(I','(J','$B','$@','&@'];
  const prefixes=['','$','%','&','(','.','$(','$)','$*','$+','%/'];
  const add=seq=>jp.push(url('iso-2022-jp',seq));
  for(const name of labels['iso-2022-jp'])jp.push(url(name,bytes));
  for(const mode of [[],...shifts.map(esc)]){
    for(const n of bytes)add([...mode,n,92,126,33,33]);
    for(const next of [...shifts,...prefixes,'$A','%B','$(C','%/@','%G','(Z','O']){
      add([...mode,...esc(next)]);
      add([...mode,...esc(next),92,126,33,33]);
      add([...mode,...esc(next),...esc('(J'),92,126]);
    }
  }
  for(const prefix of prefixes){
    for(const n of bytes)add([...esc(prefix),n,92,126]);
  }
  for(const a of bytes){
    add(bytes.flatMap(b=>[...esc('$B'),a,b,...esc('(B'),33]));
    add([...esc('$B'),...Array.from({length:73},(_,j)=>(a*31+j*113+(j%3)*49)%256)]);
  }
  compare('data-url-checked',jp,reference);
}
