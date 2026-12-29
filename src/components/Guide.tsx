import {useMemo,type ReactNode,type RefObject} from 'react';
import {flushSync} from 'react-dom';
import {Bold,Braces,Heading2,Heading3,ImagePlus,Italic,Link2,List,ListOrdered,Minus,Quote,ScrollText,Timer} from 'lucide-react';
import {sections,readMinutes} from '../utils/guide';
import {useHub} from '../contexts/HubContext';

// Small, bounded inline grammar. Links must be HTTPS. Images use a separate
// whole-line rule and have to be an attachment of the post being rendered.
function inline(text:string){
  const pattern=/(\*\*[^*\n]{1,512}\*\*|__[^_\n]{1,512}__|\*[^*\n]{1,512}\*|`[^`\n]{1,512}`|\[[^\]\n]{1,100}\]\(https:\/\/[^\s()]{1,1024}\))/g;
  const parts:ReactNode[]=[];
  let end=0;
  for(const m of text.matchAll(pattern)){
    const value=m[0],i=m.index!;
    parts.push(text.slice(end,i));
    if(value[0]==='['&&text[i-1]==='!')parts.push(value);
    else if(value[0]==='['){
      const split=value.indexOf(']('),target=value.slice(split+2,-1);
      let safe:URL|undefined;
      try{safe=new URL(target);}catch{ /* keep malformed links as text */ }
      parts.push(safe?.protocol==='https:'&&!safe.username&&!safe.password?
        <a key={i} target="_blank" rel="noopener noreferrer nofollow ugc" title={safe.hostname} href={safe.href}>
          {value.slice(1,split)}<span className="guide-host"> ↗ {safe.hostname}</span>
        </a>:value);
    }else if(value[0]==='`')parts.push(<code key={i}>{value.slice(1,-1)}</code>);
    else if(value.startsWith('**')||value.startsWith('__'))parts.push(<strong key={i}>{value.slice(2,-2)}</strong>);
    else parts.push(<em key={i}>{value.slice(1,-1)}</em>);
    end=i+value.length;
  }
  parts.push(text.slice(end));return parts;
}

export function GuideArticle({text,images,zoom}:{text:string;images:string[];zoom?:(n:number)=>void}){
  const {l}=useHub();
  const parts=useMemo(()=>sections(text,images),[text,images]);
  const toc=parts.flatMap((s,i)=>s.kind==='h2'||s.kind==='h3'?[{...s,i}]:[]);
  return <div className="guide-article">
    <div className="guide-time"><Timer size={15}/>{readMinutes(text)}{l(' 分钟阅读',' min read',' 分鐘閱讀')}</div>
    {toc.length>1&&<details className="guide-toc" open={toc.length<6}>
      <summary><ScrollText size={16}/>{l('攻略目录','Contents','攻略目錄')} · {toc.length}</summary>
      {toc.map(({text,i,kind})=><button key={i} className={kind} type="button" onClick={e=>{
        const heading=e.currentTarget.closest('.guide-article')?.querySelector<HTMLElement>('[data-section="'+i+'"]');
        heading?.scrollIntoView({block:'start'});heading?.focus({preventScroll:true});
      }}>{text.replace(/(\*\*|`|__)/g,'')}</button>)}
    </details>}
    {parts.map(({kind,text,src,number},i)=>{
      switch(kind){
        case 'h2':return <h2 data-section={i} tabIndex={-1} key={i}>{inline(text)}</h2>;
        case 'h3':return <h3 data-section={i} tabIndex={-1} key={i}>{inline(text)}</h3>;
        case 'quote':return <blockquote key={i}>{inline(text)}</blockquote>;
        case 'step':case 'bullet':return <div className="guide-line" key={i}><b>{number||'•'}</b><span>{inline(text)}</span></div>;
        case 'code':return <pre key={i}><code>{text}</code></pre>;
        case 'line':return <hr key={i}/>;
        case 'image':return <figure key={i}>
          <button type="button" disabled={!zoom} onClick={()=>zoom?.(images.indexOf(src!))}>
            <img alt={text||l('攻略配图','Guide photo','攻略圖片')} loading="lazy" src={src}/>
          </button>
          {text&&<figcaption>{text}</figcaption>}
        </figure>;
        default:return <p key={i}>{inline(text)}</p>;
      }
    })}
  </div>;
}

export function GuideTools({field,text,images,change}:{field:RefObject<HTMLTextAreaElement|null>;text:string;images:string[];change:(v:string)=>void}){
  const {l,notify}=useHub();
  function apply(next:string,start:number,end=start){
    if(next.length>20000){notify(l('已达到两万字上限。','20,000 character limit.','已達兩萬字上限。'));return;}
    // Finish this toolbar action in the current input event. Deferring
    // selection can overwrite a subsequent Select All or paste.
    flushSync(()=>change(next));
    field.current?.focus();
    field.current?.setSelectionRange(start,end);
  }
  function template(value:string){
    apply(value,value.indexOf('\n')+1);
  }
  function format(prefix:string,example:string,suffix='',block=false){
    const el=field.current,b=el?.selectionEnd??text.length;
    // A divider goes after the selection, never around it.
    const a=example?(el?.selectionStart??b):b;
    const before=text.slice(0,a),after=text.slice(b),selected=text.slice(a,b)||example;
    const lead=block&&a>0&&!before.endsWith('\n')?'\n':'';
    const tail=block&&!after.startsWith('\n')?'\n':'';
    const next=before+lead+prefix+selected+suffix+tail+after;
    const start=a+lead.length+prefix.length;
    apply(next,start,start+selected.length);
  }
  const tools=[
    [Heading2,l('章节标题','Heading','章節標題'),'## ',l('章节','Section','章節'),'',true],
    [Heading3,l('小标题','Subheading','小標題'),'### ',l('细节','Details','細節'),'',true],
    [Bold,l('加粗','Bold','粗體'),'**',l('重点','Key point','重點'),'**',false],
    [Italic,l('斜体','Italic','斜體'),'*',l('强调','Emphasis','強調'),'*',false],
    [Quote,l('引用','Quote','引用'),'> ',l('提示','Tip','提示'),'',true],
    [List,l('项目列表','Bullets','項目清單'),'- ',l('要点','Point','要點'),'',true],
    [ListOrdered,l('步骤','Steps','步驟'),'1. ',l('第一步','Step one','第一步'),'',true],
    [Link2,l('插入链接','Link','插入連結'),'[',l('链接文字','Link text','連結文字'),'](https://)',false],
    [Braces,l('代码块','Code block','程式碼區塊'),'```\n',l('代码','Code','程式碼'),'\n```',true],
    [Minus,l('分隔线','Divider','分隔線'),'---','','',true]
  ] as const;
  return <div className="guide-tools">
    <div role="toolbar" aria-label={l('攻略排版','Formatting','攻略排版')}>
      {tools.map(([Icon,name,prefix,sample,suffix,block])=>
        <button type="button" key={name} title={name} aria-label={name} onClick={()=>format(prefix,sample,suffix,block)}><Icon size={17}/></button>)}
    </div>
    {!text&&<button type="button" className="text-link" onClick={()=>template(l(
      '## 适用版本与目标\n\n## 准备工作\n- 装备或角色\n\n## 操作步骤\n1. 起手\n2. 关键操作\n\n## 常见失误\n> 注意事项',
      '## Version and goal\n\n## Setup\n- Gear or character\n\n## Walkthrough\n1. Opening\n2. Key action\n\n## Common mistakes\n> Tip',
      '## 適用版本與目標\n\n## 準備工作\n- 裝備或角色\n\n## 操作步驟\n1. 起手\n2. 關鍵操作\n\n## 常見失誤\n> 注意事項'))}>
      <ScrollText size={15}/>{l('使用攻略模板','Use guide template','使用攻略範本')}</button>}
    {!!images.length&&<div className="guide-insert"><ImagePlus size={16}/>{l('插入配图','Insert photo','插入圖片')}
      {images.map((src,i)=><button key={src} type="button" aria-label={l('插入图片 ','Insert photo ','插入圖片 ')+(i+1)}
        onClick={()=>format('![',l('图片说明','Caption','圖片說明'),']('+src+')',true)}><img src={src} alt=""/></button>)}
    </div>}
  </div>;
}
