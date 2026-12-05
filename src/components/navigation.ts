export type AppView = 'releases' | '15s-plan' | '5s-plan' | 'scenario' | 'prompts' | 'history' | 'editor';

export function isWorkshopView(view: AppView) {
  return view !== 'releases' && view !== 'editor';
}

export const workshopViews: { view: AppView; label: string }[] = [
  { view: '15s-plan', label: '제작안·자료' },
  { view: '5s-plan', label: '5초 기획' },
  { view: 'scenario', label: '기획' },
  { view: 'prompts', label: '이미지·프롬프트' },
  { view: 'history', label: '작업 기록' },
];
