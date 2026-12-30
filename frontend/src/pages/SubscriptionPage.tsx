import React, { useState } from 'react';
import { useQuery } from 'react-query';
import { Check, Download, ExternalLink, FileText, Loader2, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { plansService } from '@/services';
import type { Recibo } from '@/services/plans';
import { mensajeDeError } from '@/utils/errores';

const MERCADOPAGO_LINK =
  'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_plan_id=e3cbe4338d4d424abb2b4b3da6d229e1';
const ONEINFINITE_LINK = 'https://onei.la/mEt';
const TRIAL_DAYS = 14;

const INCLUYE = [
  'Agenda, pacientes e historia clínica',
  'Presupuestos en PDF',
  'Reportes de rentabilidad en tiempo real',
  'Calculadora de precios según tus costos',
  'Pacientes y prestaciones sin límite',
  'Soporte por correo y WhatsApp',
];

const fechaLarga = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('es-AR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

const fechaCorta = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

const importe = (monto: number, moneda: string) => {
  const numero = monto.toLocaleString('es-AR', {
    minimumFractionDigits: Number.isInteger(monto) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return moneda === 'USD' ? `USD ${numero}` : `$ ${numero}`;
};

const SubscriptionPage: React.FC = () => {
  const { data: planStatus, isLoading, isError: planError, refetch: refetchPlan } = useQuery('plan-status', () => plansService.getMyPlanStatus());
  const {
    data: recibos,
    isLoading: recibosLoading,
    isError: recibosError,
    refetch: refetchRecibos,
  } = useQuery('mis-recibos', () => plansService.getMyRecibos());
  const [descargando, setDescargando] = useState<number | null>(null);

  const isPremium = planStatus?.plan === 'premium' || planStatus?.plan === 'enterprise';
  const isTrial = planStatus?.plan === 'trial';
  const isExpired = planStatus?.trial_expirado || false;
  const daysRemaining = Math.max(planStatus?.dias_restantes ?? 0, 0);
  const trialProgress = Math.min(100, Math.round(((TRIAL_DAYS - daysRemaining) / TRIAL_DAYS) * 100));

  const descargar = async (recibo: Recibo) => {
    setDescargando(recibo.id);
    try {
      await plansService.downloadRecibo(recibo);
    } catch (error: any) {
      // Los errores de sesión, de servidor y de red ya los avisa el interceptor de axios
      const status = error?.response?.status;
      if (status && status < 500 && status !== 401 && status !== 403) {
        toast.error(mensajeDeError(error, 'No pudimos descargar el comprobante. Probá de nuevo.'));
      }
    } finally {
      setDescargando(null);
    }
  };

  if (isLoading) {
    return (
      <div className="mx-auto max-w-5xl space-y-6 p-6">
        <div className="skeleton h-9 w-56" />
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="skeleton h-72 rounded-2xl" />
          <div className="skeleton h-72 rounded-2xl" />
        </div>
      </div>
    );
  }

  // Sin este dato no sabemos si ya pagó: mejor no mostrar "Prueba gratuita" ni los botones de pago
  if (planError && !planStatus) {
    return (
      <div className="mx-auto max-w-5xl p-4 sm:p-6">
        <h1 className="mb-8 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Tu suscripción</h1>
        <div role="alert" className="card !rounded-2xl text-center">
          <p className="font-medium text-slate-900">No pudimos cargar tu suscripción.</p>
          <button type="button" onClick={() => refetchPlan()} className="btn-secondary mt-4">
            Reintentar
          </button>
        </div>
      </div>
    );
  }

  const estado = isPremium
    ? { etiqueta: 'Activa', clase: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20' }
    : isExpired
      ? { etiqueta: 'Prueba vencida', clase: 'bg-red-50 text-red-700 ring-red-600/20' }
      : isTrial
        ? { etiqueta: 'En prueba', clase: 'bg-primary-50 text-primary-700 ring-primary-600/20' }
        : { etiqueta: 'Sin datos', clase: 'bg-gray-100 text-gray-600 ring-gray-500/20' };

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <header className="mb-8">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Tu suscripción</h1>
        <p className="mt-1 text-slate-600">Tu plan, tus pagos y tus comprobantes.</p>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Estado del plan */}
        <section className="card !rounded-2xl">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-slate-500">Plan actual</p>
              <p className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
                {isPremium ? (planStatus?.plan === 'enterprise' ? 'Enterprise' : 'Premium') : 'Prueba gratuita'}
              </p>
            </div>
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${estado.clase}`}
            >
              {estado.etiqueta}
            </span>
          </div>

          {isTrial && !isExpired && (
            <div className="mt-6">
              <div className="flex items-baseline justify-between text-sm">
                <span className="font-semibold text-slate-900">
                  {daysRemaining === 1 ? 'Te queda 1 día' : `Te quedan ${daysRemaining} días`}
                </span>
                <span className="text-slate-500">de {TRIAL_DAYS}</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${trialProgress}%`,
                    backgroundImage: 'linear-gradient(90deg, #06b6d4, #3b82f6 55%, #9333ea)',
                  }}
                />
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">
                Activá tu suscripción antes de que termine la prueba y seguí con todos tus datos tal como están.
              </p>
            </div>
          )}

          {isExpired && (
            <p className="mt-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-relaxed text-red-800">
              Tu prueba terminó. Tus datos siguen guardados: activá tu suscripción para volver a usarlos.
            </p>
          )}

          {isPremium && (
            <p className="mt-6 flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-relaxed text-emerald-800">
              <ShieldCheck className="mt-0.5 h-4 w-4 flex-shrink-0" />
              Tu suscripción está al día. Gracias por confiar en Manny.
            </p>
          )}

          <dl className="mt-6 divide-y divide-slate-100 border-t border-slate-100 text-sm">
            {planStatus?.fecha_inicio_plan && (
              <div className="flex justify-between py-3">
                <dt className="text-slate-500">Desde</dt>
                <dd className="font-medium text-slate-900">{fechaLarga(planStatus.fecha_inicio_plan)}</dd>
              </div>
            )}
            {planStatus?.fecha_vencimiento && isTrial && (
              <div className="flex justify-between py-3">
                <dt className="text-slate-500">{isExpired ? 'Venció el' : 'Vence el'}</dt>
                <dd className={`font-medium ${isExpired ? 'text-red-600' : 'text-slate-900'}`}>
                  {fechaLarga(planStatus.fecha_vencimiento)}
                </dd>
              </div>
            )}
          </dl>
        </section>

        {/* Plan Premium */}
        <section className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm">
          <div
            className="absolute inset-x-0 top-0 h-1"
            style={{ backgroundImage: 'linear-gradient(90deg, #06b6d4, #3b82f6 55%, #9333ea)' }}
          />
          <p className="text-sm font-medium text-slate-500">Plan Premium</p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-4xl font-bold tracking-tight text-slate-900">$ 39.999</span>
            <span className="text-slate-500">por mes</span>
          </div>
          <p className="mt-1 text-sm text-slate-500">o USD 30 por mes si pagás desde fuera de Argentina.</p>

          <ul className="mt-6 space-y-2.5">
            {INCLUYE.map((item) => (
              <li key={item} className="flex items-start gap-2.5 text-sm text-slate-700">
                <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary-600" strokeWidth={2.5} />
                {item}
              </li>
            ))}
          </ul>

          {!isPremium ? (
            <div className="mt-7 space-y-3">
              <a href={MERCADOPAGO_LINK} target="_blank" rel="noopener noreferrer" className="btn-brand w-full">
                Pagar con MercadoPago
                <ExternalLink className="h-4 w-4" />
              </a>
              <a
                href={ONEINFINITE_LINK}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary flex w-full items-center justify-center gap-2 !rounded-xl !py-3"
              >
                Pagar en dólares con OneInfinite
                <ExternalLink className="h-4 w-4" />
              </a>
              <p className="pt-1 text-center text-xs leading-relaxed text-slate-500">
                Cuando registramos tu pago activamos el plan y te mandamos el comprobante por correo.
              </p>
            </div>
          ) : (
            <p className="mt-7 rounded-xl bg-slate-50 px-4 py-3 text-center text-sm font-medium text-slate-700">
              Este es tu plan actual.
            </p>
          )}
        </section>
      </div>

      {/* Comprobantes */}
      <section className="card mt-6 !rounded-2xl !p-0">
        <div className="px-6 py-5">
          <h2 className="text-base font-semibold text-slate-900">Comprobantes de pago</h2>
          <p className="mt-0.5 text-sm text-slate-500">
            También te llegan por correo cada vez que registramos un pago.
          </p>
        </div>

        {recibosLoading ? (
          <div className="space-y-3 border-t border-slate-100 px-6 py-5">
            <div className="skeleton h-5 w-full" />
            <div className="skeleton h-5 w-4/5" />
          </div>
        ) : recibosError && !recibos ? (
          <div role="alert" className="border-t border-slate-100 px-6 py-10 text-center">
            <p className="text-sm font-medium text-slate-900">No pudimos cargar tus comprobantes.</p>
            <button type="button" onClick={() => refetchRecibos()} className="btn-secondary mt-4">
              Reintentar
            </button>
          </div>
        ) : !recibos || recibos.length === 0 ? (
          <div className="flex flex-col items-center border-t border-slate-100 px-6 py-10 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
              <FileText className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-medium text-slate-900">Todavía no hay comprobantes</p>
            <p className="mt-1 max-w-sm text-sm text-slate-500">
              Cuando registremos tu primer pago lo vas a ver acá, listo para descargar.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {recibos.map((recibo) => (
              <li key={recibo.id} className="flex items-center gap-4 px-6 py-4">
                <div className="hidden h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-primary-50 text-primary-600 sm:flex">
                  <FileText className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-slate-900">
                    {recibo.concepto} <span className="font-normal text-slate-400">· {recibo.numero}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {fechaCorta(recibo.fecha)} · {recibo.medio_pago} · período {fechaCorta(recibo.periodo_desde)} al{' '}
                    {fechaCorta(recibo.periodo_hasta)}
                  </p>
                </div>
                <p className="text-sm font-semibold text-slate-900">{importe(recibo.monto, recibo.moneda)}</p>
                <button
                  type="button"
                  onClick={() => descargar(recibo)}
                  disabled={descargando === recibo.id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
                  aria-label={`Descargar comprobante ${recibo.numero}`}
                >
                  {descargando === recibo.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  <span className="hidden sm:inline">PDF</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="mt-6 text-center text-sm text-slate-500">
        ¿Dudas con tu suscripción?{' '}
        <a href="mailto:soporte@manny.com.ar" className="font-medium text-primary-600 hover:text-primary-700">
          Escribinos a soporte@manny.com.ar
        </a>
      </p>
    </div>
  );
};

export default SubscriptionPage;
