export type Section={kind:'h2'|'h3'|'p'|'quote'|'bullet'|'step'|'code'|'line'|'image';text:string;src?:string;number?:string};
const figure=/^!\[([^\]]{0,100})\]\((\/media\/[0-9a-f-]{36}\.(?:jpg|png|webp|gif))\)$/;
// Only rewrite the same standalone attachment syntax used by the renderer.
// Captions survive removal. Code examples and ordinary links stay untouched.
export function updateGuidePhoto(text:string,{from,to}:{from:string;to?:string}){
  if(!text.includes(from))return text;
  let code=false;
  return text.split('\n').map(source=>{
    const line=source.trim();
    if(line.startsWith('```'))code=!code;
    const image=!code&&figure.exec(line);
    if(!image||image[2]!==from)return source;
    return source.replace(line,()=>to?'!['+image[1]+']('+to+')':image[1]);
  }).join('\n');
}

export function sections(text:string,images:string[]):Section[]{
  const result:Section[]=[];
  let code:string[]|null=null,para:string[]=[];
  const flush=()=>{if(para.length){result.push({kind:'p',text:para.join('\n')});para=[];}};
  for(const source of text.replace(/\r/g,'').split('\n')){
    const line=source.trim();
    if(line.startsWith('```')){
      flush();
      if(code){result.push({kind:'code',text:code.join('\n')});code=null;}else code=[];
      continue;
    }
    if(code){code.push(source);continue;}
    if(!line){flush();continue;}
    const image=figure.exec(line),match=/^(#{1,3}|[-*]|>|\d{1,3}\.)\s+(.+)$/.exec(line);
    if(image){
      flush();
      if(images.includes(image[2]))result.push({kind:'image',src:image[2],text:image[1]});
      else if(image[1])result.push({kind:'p',text:image[1]});
    }else if(line==='---'){flush();result.push({kind:'line',text:''});}
    else if(match){
      flush();
      const [,prefix,text]=match;
      if(prefix.endsWith('.'))result.push({kind:'step',text,number:prefix.slice(0,-1)});
      else result.push({kind:prefix==='###'?'h3':prefix.startsWith('#')?'h2':prefix==='>'?'quote':'bullet',text});
    }else para.push(source);
  }
  flush();
  if(code)result.push({kind:'code',text:code.join('\n')});
  return result;
}
export const readMinutes=(text:string)=>Math.max(1,Math.ceil(text.replace(/\s+/g,'').length/400));
export const excerpt=(text:string)=>text.slice(0,800)
  .replace(/^!\[[^\]]{0,100}\]\(\/media\/[^)]+\)$/gm,'').replace(/^(\s*#{1,3}|>|[-*])\s+/gm,'')
  .replace(/(\*\*|`|__)/g,'').replace(/\[([^\]]+)\]\(https:\/\/[^)]+\)/g,'$1').replace(/\s+/g,' ').trim().slice(0,220);
