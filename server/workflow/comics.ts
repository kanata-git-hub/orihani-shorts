import { readComicPackage, type ComicChoice } from '../../src/workflow/comicPackage';
import { WEEKLY_FOLDER } from './weekly';
import { readDriveImages } from './weeklyImages';

export const COMIC_FILE_PATTERN=/^\[(\d{4}-\d{2}-\d{2})\] 하찮은 오리 일상 만화 (\d+)(?:-(\d+))?화\.json$/;
type DriveFile={id:string;name:string;mimeType:string;modifiedTime?:string};
export type ComicCatalog={episodes:ComicChoice[];checkedAt:string};
async function boundedText(response:Response,limit:number) {
  if(!response.ok) throw Error(`만화 파일을 읽지 못했습니다(${response.status}).`);
  if(Number(response.headers.get('content-length'))>limit) throw Error('만화 목록 파일이 너무 큽니다.');
  const reader=response.body?.getReader(); if(!reader) throw Error('만화 파일이 비어 있습니다.');
  let length=0;const chunks:Uint8Array[]=[];
  try { for(;;) { const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>limit)throw Error('만화 목록 파일이 너무 큽니다.');chunks.push(value); } }
  finally { await reader.cancel().catch(()=>{});reader.releaseLock(); }
  return Buffer.concat(chunks).toString('utf8');
}
export function selectComicFiles(files:DriveFile[]) {
  return files.filter(file=>{
    const match=typeof file?.name==='string'&&COMIC_FILE_PATTERN.exec(file.name);
    if(!match||typeof file.id!=='string'||!/^[\w-]{20,200}$/.test(file.id)||!['application/json','text/plain','application/octet-stream'].includes(file.mimeType)) return false;
    const date=new Date(match[1]+'T00:00:00Z');
    if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==match[1]) throw Error('만화 파일명의 날짜를 확인해주세요.');
    const first=Number(match[2]),last=Number(match[3]||match[2]);
    if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first<1||last<first||last-first>11) throw Error('만화 파일명에는 연속된 1~12편을 적어주세요.');
    return true;
  }).sort((a,b)=>b.name.slice(1,11).localeCompare(a.name.slice(1,11))||(b.modifiedTime||'').localeCompare(a.modifiedTime||'')||a.id.localeCompare(b.id));
}

export function createComicReader(options:{key:()=>string|undefined;fetch?:typeof fetch;now?:()=>number}) {
  const request=options.fetch||fetch,now=options.now||Date.now;
  let cached:ComicCatalog|undefined,pending:Promise<ComicCatalog>|undefined;
  const load=async():Promise<ComicCatalog>=>{
    const key=options.key(); if(!key) throw Error('서버의 Drive 연결 키 설정이 필요합니다.');
    const init={headers:{'x-goog-api-key':key},signal:AbortSignal.timeout(30000),redirect:'error' as const};
    const files:DriveFile[]=[];let pageToken:string|undefined;
    for(let page=0;page<10;page++) {
      const url=new URL('https://www.googleapis.com/drive/v3/files');
      url.search=new URLSearchParams({q:`'${WEEKLY_FOLDER}' in parents and trashed = false`,pageSize:'1000',fields:'nextPageToken,incompleteSearch,files(id,name,mimeType,modifiedTime)',...(pageToken?{pageToken}:{})}).toString();
      const result=JSON.parse(await boundedText(await request(url,init),2500000));
      if(!Array.isArray(result.files)||result.incompleteSearch) throw Error('만화 목록을 모두 확인하지 못했습니다. 다시 시도해주세요.');
      files.push(...result.files);pageToken=result.nextPageToken;
      if(!pageToken)break;
      if(typeof pageToken!=='string'||page===9) throw Error('만화 폴더 목록이 너무 깁니다.');
    }
    const selected=selectComicFiles(files);
    if(selected.length>100) throw Error('만화 목록 파일이 너무 많습니다. 이전 판본을 정리해주세요.');
    const episodes=new Map<number,ComicChoice>();
    for(const file of selected) {
      const [, ,first,last]=COMIC_FILE_PATTERN.exec(file.name)!;
      const numbers=Array.from({length:Number(last||first)-Number(first)+1},(_,i)=>Number(first)+i);
      // A new one-episode correction does not hide other episodes in an older bundle.
      if(numbers.every(n=>episodes.has(n))) continue;
      const pack=readComicPackage(await boundedText(await request(`https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`,init),500000));
      if(pack.episodes.length!==numbers.length||pack.episodes.some(e=>!numbers.includes(e.number))) throw Error('만화 파일명과 회차 내용이 다릅니다.');
      for(const episode of pack.episodes) if(!episodes.has(episode.number)) episodes.set(episode.number,{...episode,revision:pack.revision});
    }
    return {episodes:[...episodes.values()].sort((a,b)=>a.number-b.number),checkedAt:new Date(now()).toISOString()};
  };
  const catalog=async(refresh=false)=>{
    if(cached&&now()-Date.parse(cached.checkedAt)<(refresh?5000:60000))return cached;
    if(!pending)pending=load().then(value=>(cached=value)).finally(()=>{pending=undefined;});
    return pending;
  };
  const images=async(number:number,revision:string)=>{
    if(!Number.isSafeInteger(number)||number<1||!revision||revision.length>200) throw Error('만화 회차와 버전을 확인해주세요.');
    const entry=(await catalog()).episodes.find(e=>e.number===number&&e.revision===revision);
    if(!entry)throw Error('만화가 갱신되었습니다. 목록을 새로고침해주세요.');
    const result=await readDriveImages(Object.fromEntries(entry.slides.map(s=>[String(s.order),s])),options);
    for(const slide of entry.slides) {
      const value=result[String(slide.order)];
      const bytes=Buffer.from(value.split(',')[1],'base64');
      if(!value.startsWith('data:image/png;')||bytes.length<24||bytes.toString('ascii',12,16)!=='IHDR'||bytes.readUInt32BE(16)!==slide.width||bytes.readUInt32BE(20)!==slide.height)throw Error(`만화는 제작안과 같은 ${slide.width}×${slide.height} PNG 이미지로 준비해주세요.`);
    }
    return {number,revision,images:result};
  };
  return {catalog,images};
}
export const comics=createComicReader({key:()=>process.env.WEEKLY_DRIVE_API_KEY||process.env.GEMINI_API_KEY});
