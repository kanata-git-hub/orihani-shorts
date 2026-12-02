import { useEffect, useRef, useState } from 'react';
import { BookOpen, Copy, Download, RefreshCw } from 'lucide-react';
import { authFetch } from '../authFetch';
import { comicDownloadName, COMIC_SERIES, readComicPackage, type ComicChoice } from './comicPackage';
import { downloadFile, imageFile, sceneImageName } from './share';
import { keyframeArchive } from './keyframeArchive';
import { comicPostChoices } from './comicPosts';
import './comics.css';

export function ComicLibrary({disabled=false}:{disabled?:boolean}) {
  const [episodes,setEpisodes]=useState<ComicChoice[]>([]),[number,setNumber]=useState(0);
  const [images,setImages]=useState<Record<string,string>>({}),[status,setStatus]=useState(''),[loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[opened,setOpened]=useState(false);
  const [copying,setCopying]=useState(false),[copyStatus,setCopyStatus]=useState('');
  const captionField=useRef<HTMLTextAreaElement>(null);
  const request=useRef(0),abort=useRef<AbortController|null>(null);
  const chosen=episodes.find(e=>e.number===number);
  const [postNumber,setPostNumber]=useState(0);
  const posts=comicPostChoices(episodes);
  const post=posts.find(e=>e.number===postNumber)??posts.find(e=>e.number===number)??posts[0];
  const caption=post?.caption||'';
  useEffect(()=>{setPostNumber(number);},[number]);
  useEffect(()=>{setCopyStatus('');},[post?.number,caption]);
  useEffect(()=>()=>{request.current++;abort.current?.abort();},[]);
  const refresh=async()=>{
    const id=++request.current;abort.current?.abort();abort.current=new AbortController();
    setLoading(true);setImages({});setStatus('만화 목록을 확인하고 있습니다.');
    try {
      const response=await authFetch('/api/editor/comics?refresh=1',{signal:AbortSignal.any([abort.current.signal,AbortSignal.timeout(35000)])});
      const data=await response.json();if(!response.ok)throw Error(data.error||'만화 목록을 불러오지 못했습니다.');
      if(!Array.isArray(data.episodes)||data.episodes.length>1200)throw Error('만화 목록을 확인해주세요.');
      const checked:ComicChoice[]=data.episodes.map((e:any)=>({...readComicPackage(JSON.stringify({format:'orihani-comic',version:1,series:COMIC_SERIES,revision:e.revision,episodes:[e]})).episodes[0],revision:e.revision}));
      if(new Set(checked.map(e=>e.number)).size!==checked.length)throw Error('만화 회차가 중복됩니다.');
      if(id!==request.current)return;
      setEpisodes(checked);setNumber(current=>checked.some(e=>e.number===current)?current:(checked[0]?.number||0));
      setStatus(checked.length?'회차를 고른 뒤 만화를 열어주세요.':'아직 등록된 만화가 없습니다.');
    } catch(e) {if(id===request.current)setStatus(e instanceof Error?e.message:'만화 목록을 불러오지 못했습니다.');}
    finally {if(id===request.current)setLoading(false);}
  };
  const open=async()=>{
    if(!chosen)return;const id=++request.current;abort.current?.abort();abort.current=new AbortController();
    setLoading(true);setImages({});setStatus('만화 이미지를 불러오고 있습니다.');
    try {
      const response=await authFetch(`/api/editor/comics/${chosen.number}/images?revision=${encodeURIComponent(chosen.revision)}`,{signal:AbortSignal.any([abort.current.signal,AbortSignal.timeout(90000)])});
      const data=await response.json();if(!response.ok)throw Error(data.error||'만화를 불러오지 못했습니다.');
      if(data.number!==chosen.number||data.revision!==chosen.revision||!data.images||typeof data.images!=='object'||Object.keys(data.images).length!==chosen.slides.length||chosen.slides.some(s=>typeof data.images[s.order]!=='string'||!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(data.images[s.order])))throw Error('만화 이미지와 회차가 일치하지 않습니다. 목록을 새로고침해주세요.');
      if(id!==request.current)return;
      setImages(data.images);setStatus(`${chosen.slides.length}장 모두 준비되었습니다. 순서대로 넘겨보거나 저장하세요.`);
    }catch(e){if(id===request.current)setStatus(e instanceof Error?e.message:'만화를 불러오지 못했습니다.');}
    finally{if(id===request.current)setLoading(false);}
  };
  const all=async()=>{
    if(!chosen)return;setSaving(true);
    try {
      const file=await keyframeArchive(comicDownloadName(chosen.number),chosen.slides.map(s=>({imageTitle:String(s.order)})),images);
      downloadFile(new File([file],`${comicDownloadName(chosen.number)}_${chosen.slides.length}장.zip`,{type:'application/zip'}));
      setStatus('회차 전체 ZIP 다운로드를 시작했습니다.');
    }catch(e){setStatus(e instanceof Error?e.message:'다운로드를 시작하지 못했습니다.');}
    finally{setSaving(false);}
  };
  const copyCaption=async()=>{
    const text=caption;if(!text)return;
    setCopying(true);setCopyStatus('');
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus('게시글과 해시태그를 복사했습니다. 인스타그램에 붙여넣으세요.');
    } catch {
      captionField.current?.focus();captionField.current?.select();
      setCopyStatus('자동 복사가 되지 않아 글을 선택했습니다. 선택한 글을 복사해 주세요.');
    } finally {setCopying(false);}
  };
  const ready=chosen&&chosen.slides.every(s=>images[s.order]);
  const busy=disabled||loading||saving||copying;
  return <section className="ori-comics" aria-label="만화 보기와 다운로드">
    <button type="button" className="ori-comic-heading" aria-expanded={opened} aria-controls="ori-comic-library" disabled={disabled} onClick={()=>{setOpened(!opened);if(!opened&&!episodes.length&&!loading)void refresh();}}>
      <BookOpen size={22} aria-hidden="true"/><span>만화 보기 · 다운로드</span><span>{opened?'접기':'열기'}</span>
    </button>
    <div id="ori-comic-library" hidden={!opened}>
      <p>하찮은 오리 일상 · 한 장에 한 컷씩 넘기는 만화</p>
      <div className="ori-comic-controls">
        <select aria-label="만화 회차" value={number} disabled={busy||!episodes.length} onChange={e=>{request.current++;setNumber(Number(e.target.value));setImages({});setStatus('선택한 회차의 만화를 열어주세요.');}}>
          {!episodes.length&&<option value={0}>등록된 회차 없음</option>}
          {episodes.map(e=><option key={e.number} value={e.number}>만화 {e.number}화 · {e.title} ({e.slides.length}장)</option>)}
        </select>
        <button type="button" disabled={busy} onClick={()=>void refresh()} aria-label="만화 목록 새로고침"><RefreshCw size={18} aria-hidden="true"/></button>
        <button type="button" disabled={busy||!chosen} onClick={()=>void open()}>만화 열기</button>
      </div>
      <p role="status" aria-live="polite">{status}</p>
      {post&&<div className="ori-comic-post">
        <label className="ori-comic-controls">게시글 회차
          <select aria-label="게시글 회차" value={post.number} disabled={disabled||copying} onChange={e=>setPostNumber(Number(e.target.value))}>
            {posts.map(e=><option key={e.number} value={e.number}>{e.number}화 · {e.title}</option>)}
          </select>
        </label>
        <button type="button" className="ori-comic-copy" disabled={disabled||copying} onClick={()=>void copyCaption()}><Copy size={18} aria-hidden="true"/> 게시글·해시태그 복사</button>
        <textarea ref={captionField} className="ori-comic-caption" aria-label="인스타툰 게시글과 해시태그" readOnly rows={7} value={caption}/>
        <p role="status" aria-live="polite">{copyStatus}</p>
      </div>}
      {ready&&<>
        <button type="button" className="ori-comic-download" disabled={busy} onClick={()=>void all()}><Download size={18} aria-hidden="true"/> {chosen.slides.length}장 전체 ZIP 다운로드</button>
        <div className="ori-comic-pages" role="region" aria-label={`만화 ${chosen.number}화, 좌우로 넘겨보기`} tabIndex={0}>
          {chosen.slides.map(s=><figure key={s.order}>
            <img src={images[s.order]} alt={`만화 ${chosen.number}화 ${chosen.title}, ${s.order}/${chosen.slides.length}컷`} width={s.width} height={s.height}/>
            <figcaption><span>{s.order} / {chosen.slides.length}</span><button type="button" disabled={busy} onClick={()=>downloadFile(imageFile(images[s.order],sceneImageName(comicDownloadName(chosen.number),s.order)))}>이 컷 다운로드</button></figcaption>
          </figure>)}
        </div>
      </>}
    </div>
  </section>;
}
