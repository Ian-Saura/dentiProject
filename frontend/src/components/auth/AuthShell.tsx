import React from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';

interface AuthShellProps {
  title: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  /** Texto bajo el formulario (por ejemplo, el link a "Iniciá sesión"). */
  footer?: React.ReactNode;
}

const BENEFICIOS = [
  { titulo: 'Agenda y pacientes en un solo lugar', texto: 'Turnos, historia clínica y presupuestos conectados.' },
  { titulo: 'Tu rentabilidad, al día', texto: 'Sabé cuánto ganás con cada tratamiento y cuánto te cuesta cada hora.' },
  { titulo: 'Tus datos, protegidos', texto: 'Cada consultorio ve solo su información.' },
];

/**
 * Marco compartido de las pantallas de acceso (ingreso, registro, contraseña).
 * En celular se ve solo el formulario; el panel de marca aparece desde 1024 px.
 */
const AuthShell: React.FC<AuthShellProps> = ({ title, subtitle, children, footer }) => {
  return (
    <div className="min-h-screen bg-white lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
      <main className="flex min-h-screen flex-col px-6 py-8 sm:px-10 lg:px-16">
        <Link to="/" className="inline-flex items-center gap-2.5 self-start" aria-label="Manny, volver al inicio">
          <img src="/manny-mark.png" alt="" className="h-9 w-auto" />
          <span className="text-xl font-bold tracking-tight text-slate-900">Manny</span>
        </Link>

        <div className="flex flex-1 items-center py-10">
          <div className="mx-auto w-full max-w-[400px]">
            <h1 className="text-[28px] font-bold leading-tight tracking-tight text-slate-900">{title}</h1>
            {subtitle && <p className="mt-2 text-[15px] leading-relaxed text-slate-600">{subtitle}</p>}
            <div className="mt-8">{children}</div>
            {footer && <div className="mt-8 text-center text-sm text-slate-600">{footer}</div>}
          </div>
        </div>

        <p className="text-center text-xs text-slate-400">
          © {new Date().getFullYear()} Manny ·{' '}
          <Link to="/terminos" className="hover:text-slate-600">Términos</Link> ·{' '}
          <Link to="/privacidad" className="hover:text-slate-600">Privacidad</Link>
        </p>
      </main>

      <aside className="relative hidden overflow-hidden lg:block">
        <div
          className="absolute inset-0"
          style={{ backgroundImage: 'linear-gradient(140deg, #0891b2 0%, #2563eb 48%, #7e22ce 100%)' }}
        />
        <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-white/10 blur-3xl" />
        <div className="absolute -bottom-32 -left-16 h-96 w-96 rounded-full bg-white/10 blur-3xl" />

        <div className="relative flex h-full flex-col justify-center px-14 xl:px-20">
          <p className="text-sm font-semibold uppercase tracking-[0.14em] text-white/70">Gestión para consultorios</p>
          <h2 className="mt-4 max-w-md text-4xl font-bold leading-[1.15] tracking-tight text-white">
            Tu consultorio, más inteligente.
          </h2>
          <ul className="mt-10 max-w-md space-y-6">
            {BENEFICIOS.map((beneficio) => (
              <li key={beneficio.titulo} className="flex gap-4">
                <span className="mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-white/15 ring-1 ring-white/25">
                  <Check className="h-3.5 w-3.5 text-white" strokeWidth={3} />
                </span>
                <div>
                  <p className="font-semibold text-white">{beneficio.titulo}</p>
                  <p className="mt-0.5 text-sm leading-relaxed text-white/75">{beneficio.texto}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
};

/** Separador "o con tu email" entre el botón de Google y el formulario. */
export const AuthDivider: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="my-6 flex items-center gap-4">
    <div className="h-px flex-1 bg-slate-200" />
    <span className="text-xs font-medium uppercase tracking-wider text-slate-400">{children}</span>
    <div className="h-px flex-1 bg-slate-200" />
  </div>
);

export default AuthShell;
