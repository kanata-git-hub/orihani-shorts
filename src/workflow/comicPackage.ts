export const COMIC_SERIES = '하찮은 오리 일상';
export const MAX_COMIC_PACKAGE_CHARS = 160000;
export interface ComicSlide { order:number; fileId:string; sha256:string; width:1080; height:1350|1920 }
export interface ComicEpisode { number:number; title:string; slides:ComicSlide[]; caption?:string }
export interface ComicPackage { format:'orihani-comic'; version:1; series:typeof COMIC_SERIES; revision:string; episodes:ComicEpisode[] }
export type ComicChoice = ComicEpisode & { revision:string };
const fail = ():never => { throw Error('만화 파일의 회차·순서·이미지 연결을 확인해주세요.'); };
export function readComicPackage(raw:string):ComicPackage {
  if(raw.length > MAX_COMIC_PACKAGE_CHARS) fail();
  let v:any; try { v=JSON.parse(raw.replace(/^\uFEFF/,'')); } catch { fail(); }
  if(v?.format!=='orihani-comic'||v.version!==1||v.series!==COMIC_SERIES||typeof v.revision!=='string'||!v.revision.trim()||v.revision.length>200||!Array.isArray(v.episodes)||!v.episodes.length||v.episodes.length>12) fail();
  const seen=new Set<number>();
  const episodes=v.episodes.map((e:any):ComicEpisode=>{
    if(!Number.isSafeInteger(e?.number)||e.number<1||seen.has(e.number)||typeof e.title!=='string'||!e.title.trim()||e.title.length>200||!Array.isArray(e.slides)||e.slides.length<3||e.slides.length>5) fail();
    seen.add(e.number);
    if(e.caption!==undefined&&(typeof e.caption!=='string'||e.caption.length>5000)) fail();
    const ids=new Set<string>();
    const slides=e.slides.map((s:any,i:number):ComicSlide=>{
      if(s?.order!==i+1||s.width!==1080||![1350,1920].includes(s.height)||s.height!==e.slides[0].height||typeof s.fileId!=='string'||!/^[\w-]{20,200}$/.test(s.fileId)||ids.has(s.fileId)||typeof s.sha256!=='string'||!/^[a-f0-9]{64}$/.test(s.sha256)) fail();
      ids.add(s.fileId); return {order:s.order,fileId:s.fileId,sha256:s.sha256,width:1080,height:s.height};
    });
    return {number:e.number,title:e.title,slides,...(e.caption!==undefined?{caption:e.caption}:{})};
  });
  return {format:'orihani-comic',version:1,series:COMIC_SERIES,revision:v.revision,episodes};
}

export function comicDownloadName(number:number,order?:number):string {
  return `하찮은오리일상_만화_${String(number).padStart(2,'0')}화${order===undefined?'':`_${String(order).padStart(2,'0')}`}`;
}
