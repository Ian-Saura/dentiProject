import { useLayoutEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { LogOut } from 'lucide-react';

export default function ImpersonationBanner() {
  const { user, isImpersonating, exitImpersonation } = useAuth();

  // Los menús y encabezados fijos usan esta medida para quedar debajo de la barra y no tapados por ella.
  useLayoutEffect(() => {
    if (!isImpersonating) return;
    const raiz = document.documentElement;
    raiz.style.setProperty('--alto-aviso', '3rem');
    return () => {
      raiz.style.removeProperty('--alto-aviso');
    };
  }, [isImpersonating]);

  if (!isImpersonating) return null;

  return (
    <div className="sticky top-0 z-50 flex h-12 items-center justify-center gap-3 bg-orange-500 px-3 text-white shadow-lg">
      <span className="min-w-0 truncate text-sm font-semibold">
        Estás usando la cuenta de {user?.nombre || user?.username}
      </span>
      <button
        type="button"
        onClick={exitImpersonation}
        className="flex flex-shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-white px-3 py-1.5 text-sm font-bold text-orange-600 transition-colors hover:bg-orange-100"
      >
        <LogOut className="h-4 w-4" />
        Volver a mi cuenta
      </button>
    </div>
  );
}
