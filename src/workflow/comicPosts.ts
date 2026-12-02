import type { ComicChoice } from './comicPackage';

// Original Instagram comic posts from 2026-12-02, plus episode 9.
// New package captions take priority; never reuse a post for a different title.
const approvedPosts: Record<number, {title:string;caption:string}> = {
  1: {"title":"눈싸움 하자더니 공사를 시작함","caption":"하찮은 오리 일상 1화｜눈싸움 하자더니 공사를 시작함\n\n가볍게 놀자고 했는데, 준비가 가볍지 않다.\n\n#하찮은오리일상 #인스타툰 #일상툰 #눈싸움 #겨울일상"},
  2: {"title":"원장님이 우리 흑역사를 전시 중","caption":"하찮은 오리 일상 2화｜원장님이 우리 흑역사를 전시 중\n\n준 사람은 숨기고 싶은데, 받은 사람은 자꾸 꺼내놓는다.\n\n#하찮은오리일상 #인스타툰 #일상툰 #선물 #친구사이"},
  3: {"title":"마감했는데 또 왔다","caption":"하찮은 오리 일상 3화｜마감했는데 또 왔다\n\n한 명은 저녁을, 한 명은 커피를 준비했다.\n\n#하찮은오리일상 #인스타툰 #일상툰 #퇴근후 #카페일상"},
  4: {"title":"사장님은 여기 앉으세요","caption":"하찮은 오리 일상 4화｜사장님은 여기 앉으세요\n\n일을 맡겼는데 손이 자꾸 먼저 나간다.\n\n#하찮은오리일상 #인스타툰 #일상툰 #카페사장 #직장인공감"},
  5: {"title":"정확히 반","caption":"하찮은 오리 일상 5화｜정확히 반\n\n분명히 반씩 먹기로 했다.\n\n#하찮은오리일상 #인스타툰 #일상툰 #디저트 #친구사이"},
  6: {"title":"다 팔렸는데요","caption":"하찮은 오리 일상 6화｜다 팔렸는데요\n\n먹는 일에는 계획이 있다.\n\n#하찮은오리일상 #인스타툰 #일상툰 #케이크 #디저트"},
  7: {"title":"마지막 손님","caption":"하찮은 오리 일상 7화｜마지막 손님\n\n같이 먹으려고, 아직 한 입도 안 먹었다.\n\n#하찮은오리일상 #인스타툰 #일상툰 #퇴근후 #친구사이"},
  8: {"title":"사장님 돌아오셨다","caption":"하찮은 오리 일상 8화｜사장님 돌아오셨다\n\n같은 걸 보고도 궁금한 게 다르다.\n\n#하찮은오리일상 #인스타툰 #일상툰 #푸딩 #호기심"},
  9: {"title":"끝난 줄 알았는데","caption":"하찮은 오리 일상 9화｜끝난 줄 알았는데\n\n내 몫은 다 준 줄 알았다.\n친구 생각은 달랐다.\n\n#하찮은오리일상 #인스타툰 #일상툰 #디저트 #친구"},
};

export function comicPost(episode?: Pick<ComicChoice, 'number'|'title'|'caption'>): string {
  if (!episode) return '';
  if (episode.caption) return episode.caption;
  const saved = approvedPosts[episode.number];
  return saved?.title === episode.title ? saved.caption : '';
}

export type ComicPost = {number:number;title:string;caption:string};

export function comicPostChoices(episodes: Pick<ComicChoice, 'number'|'title'|'caption'>[]): ComicPost[] {
  const posts = new Map<number, ComicPost>();
  for (const [number, saved] of Object.entries(approvedPosts)) {
    posts.set(Number(number), {number:Number(number), ...saved});
  }
  for (const episode of episodes) {
    posts.set(episode.number, {number:episode.number, title:episode.title, caption:comicPost(episode)});
  }
  return [...posts.values()].filter(post=>post.caption).sort((a,b)=>a.number-b.number);
}
