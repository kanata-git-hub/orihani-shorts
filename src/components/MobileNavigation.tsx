import { Clapperboard, Film, Wrench } from 'lucide-react';
import { isWorkshopView, type AppView } from './navigation';

export function MobileNavigation({ view, setView, disabled }: {
  view: AppView;
  setView: (view: AppView) => void;
  disabled: boolean;
}) {
  const items = [
    { view: 'releases' as const, label: '완성 영상', icon: Film, active: view === 'releases' },
    { view: 'editor' as const, label: '영상 편집', icon: Clapperboard, active: view === 'editor' },
    { view: '15s-plan' as const, label: '작업실', icon: Wrench, active: isWorkshopView(view) },
  ];
  return <nav className="ori-mobile-nav ori-release-navigation lg:hidden" aria-label="주요 메뉴">
    {items.map(item => <button key={item.view} type="button" disabled={disabled}
      aria-current={item.active ? 'page' : undefined}
      onClick={() => setView(item.view === '15s-plan' && isWorkshopView(view) ? view : item.view)}>
      <item.icon size={22} strokeWidth={item.active ? 2.4 : 1.8} aria-hidden="true" />
      <span>{item.label}</span>
    </button>)}
  </nav>;
}
