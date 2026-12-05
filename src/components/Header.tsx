import { CircleUserRound, LogOut, Shield } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { isWorkshopView, type AppView } from './navigation';

interface HeaderProps {
  view: AppView;
  setView: (view: AppView) => void;
  setViewingHistoryId: (id: string | null) => void;
}

export function Header({ view, setView }: HeaderProps) {
  const { isAdmin, logout } = useAuth();
  const items = [
    { view: 'releases' as const, label: '완성 영상', active: view === 'releases' },
    { view: 'editor' as const, label: '영상 편집', active: view === 'editor' },
    { view: '15s-plan' as const, label: '작업실', active: isWorkshopView(view) },
  ];
  return (
    <header className="ori-header h-14 md:h-16 bg-white text-[#552c24] flex items-center justify-between px-4 md:px-6 shrink-0 shadow-sm z-10 border-b-2 border-[#552c24]">
      <div className="ori-brand flex items-center gap-2 md:gap-3">
        <img src="/icon.png" alt="" className="w-10 h-10 md:w-12 md:h-12 rounded-full object-cover shrink-0 bg-white" />
        <h1 className="text-xl md:text-2xl font-black tracking-tight truncate mt-0.5">오리쇼츠</h1>
      </div>
      <div className="flex items-center gap-6">
        <details className="ori-account lg:hidden">
          <summary aria-label="계정 메뉴"><CircleUserRound size={22} aria-hidden="true" /></summary>
          <div>
            {isAdmin && <a href="/admin"><Shield size={16} aria-hidden="true" />관리자</a>}
            <button type="button" onClick={logout}><LogOut size={16} aria-hidden="true" />로그아웃</button>
          </div>
        </details>
        <nav className="ori-desktop-nav hidden lg:flex items-center gap-5 text-sm font-bold" aria-label="주요 메뉴">
          {items.map(item => <button key={item.view} type="button" aria-current={item.active ? 'page' : undefined}
            onClick={() => setView(item.view === '15s-plan' && isWorkshopView(view) ? view : item.view)}
            className={item.active ? 'border-b-2 border-[#552c24] pb-1' : 'opacity-60 hover:opacity-100'}>{item.label}</button>)}
          {isAdmin && <a href="/admin" className="flex items-center gap-1 opacity-70 text-xs"><Shield size={14} aria-hidden="true" />관리자</a>}
          <button type="button" onClick={logout} className="opacity-60 hover:opacity-100 text-xs underline">로그아웃</button>
        </nav>
      </div>
    </header>
  );
}
