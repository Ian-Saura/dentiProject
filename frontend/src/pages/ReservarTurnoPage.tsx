import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ArrowLeft, CalendarPlus, Check, ChevronLeft, ChevronRight, Clock, Download, Loader2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { SlotDisponible } from '../types/turnos';
import * as turnosService from '../services/turnos';
import { dateInputToISO } from '../utils/dateUtils';

const DIAS_POR_VENTANA = 14;
const MAX_DIAS_ADELANTE = 90;

const ESPECIALIDADES: Record<string, string> = {
  odontologia: 'Odontología',
  dermatologia: 'Dermatología',
  kinesiologia: 'Kinesiología',
};

interface LinkInfo {
  duracion_minutos: number;
  mensaje_personalizado?: string;
  nombre_profesional: string;
  especialidad: string;
}

type Paso = 'horario' | 'datos' | 'listo';

/** YYYY-MM-DD en hora local (toISOString usa UTC y de noche corre el día). */
const claveDia = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const desdeClave = (clave: string) => {
  const [y, m, d] = clave.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
};

const sumarDias = (d: Date, dias: number) => {
  const copia = new Date(d);
  copia.setDate(copia.getDate() + dias);
  return copia;
};

const mayuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);

const diaLargo = (clave: string) =>
  mayuscula(desdeClave(clave).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' }));

const horaCorta = (hora: string) => hora.substring(0, 5);

const conPunto = (texto: string) => (/[.!?]$/.test(texto.trim()) ? texto.trim() : `${texto.trim()}.`);

const iniciales = (nombre: string) =>
  nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((parte) => parte[0]?.toUpperCase())
    .join('');

/** Fecha y hora "flotantes" (sin zona): el calendario las toma en la hora local del paciente. */
const sello = (fecha: string, hora: string) => `${fecha.replace(/-/g, '')}T${hora.replace(/:/g, '').padEnd(6, '0').slice(0, 6)}`;

const horaFin = (slot: SlotDisponible, duracion: number) => {
  if (slot.hora_fin) return slot.hora_fin;
  const [h, m] = slot.hora_inicio.split(':').map(Number);
  const total = h * 60 + m + duracion;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}:00`;
};

export default function ReservarTurnoPage() {
  const { token } = useParams<{ token: string }>();

  const [link, setLink] = useState<LinkInfo | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [cargandoLink, setCargandoLink] = useState(true);

  const [inicioVentana, setInicioVentana] = useState(0);
  const [slotsPorDia, setSlotsPorDia] = useState<Record<string, SlotDisponible[]>>({});
  const [cargandoSlots, setCargandoSlots] = useState(false);
  const [diaElegido, setDiaElegido] = useState<string | null>(null);
  const [slotElegido, setSlotElegido] = useState<SlotDisponible | null>(null);

  const [paso, setPaso] = useState<Paso>('horario');
  const [reservando, setReservando] = useState(false);

  const [nombre, setNombre] = useState('');
  const [apellido, setApellido] = useState('');
  const [dni, setDni] = useState('');
  const [telefono, setTelefono] = useState('');
  const [email, setEmail] = useState('');
  const [motivo, setMotivo] = useState('');

  const duracion = link?.duracion_minutos ?? 30;

  const dias = useMemo(() => {
    const hoy = new Date();
    hoy.setHours(12, 0, 0, 0);
    return Array.from({ length: DIAS_POR_VENTANA }, (_, i) => claveDia(sumarDias(hoy, inicioVentana + i)));
  }, [inicioVentana]);

  useEffect(() => {
    if (!token) return;
    let vigente = true;
    setCargandoLink(true);
    turnosService
      .getLinkInfo(token)
      .then((info) => {
        if (!vigente) return;
        setLink(info);
        document.title = `Reservar turno · ${info.nombre_profesional}`;
      })
      .catch((error: any) => {
        if (!vigente) return;
        const detalle = error.response?.data?.detail;
        setLinkError(typeof detalle === 'string' ? detalle : 'No pudimos abrir este enlace.');
      })
      .finally(() => vigente && setCargandoLink(false));
    return () => {
      vigente = false;
    };
  }, [token]);

  const cargarSlots = async (elegirPrimero: boolean) => {
    if (!token) return;
    setCargandoSlots(true);
    try {
      const respuesta = await turnosService.getDisponibilidadPorToken(token, dias[0], dias[dias.length - 1]);
      const agrupados: Record<string, SlotDisponible[]> = {};
      for (const slot of respuesta.slots || []) {
        (agrupados[slot.fecha] ||= []).push(slot);
      }
      Object.values(agrupados).forEach((lista) => lista.sort((a, b) => a.hora_inicio.localeCompare(b.hora_inicio)));
      setSlotsPorDia(agrupados);
      if (elegirPrimero) {
        setDiaElegido(dias.find((dia) => agrupados[dia]?.length) ?? null);
        setSlotElegido(null);
      }
    } catch (error: any) {
      const detalle = error.response?.data?.detail;
      toast.error(typeof detalle === 'string' ? detalle : 'No pudimos cargar los horarios. Probá de nuevo.');
      setSlotsPorDia({});
    } finally {
      setCargandoSlots(false);
    }
  };

  useEffect(() => {
    if (link) cargarSlots(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link, dias]);

  const slotsDelDia = diaElegido ? slotsPorDia[diaElegido] ?? [] : [];
  const manana = slotsDelDia.filter((slot) => slot.hora_inicio < '12:00');
  const tarde = slotsDelDia.filter((slot) => slot.hora_inicio >= '12:00');
  const hayAlgunHorario = dias.some((dia) => slotsPorDia[dia]?.length);

  const reservar = async () => {
    if (!slotElegido || !token) return;
    setReservando(true);
    try {
      await turnosService.reservarTurnoConToken(token, {
        fecha: dateInputToISO(slotElegido.fecha) || slotElegido.fecha,
        hora_inicio: slotElegido.hora_inicio,
        duracion_minutos: duracion,
        nombre_paciente: nombre.trim(),
        apellido_paciente: apellido.trim(),
        dni_paciente: dni.trim(),
        telefono_paciente: telefono.trim(),
        email_paciente: email.trim() || undefined,
        motivo_consulta: motivo.trim() || undefined,
      });
      setPaso('listo');
      window.scrollTo({ top: 0 });
    } catch (error: any) {
      const detalle = error.response?.data?.detail;
      toast.error(typeof detalle === 'string' ? detalle : 'No pudimos reservar el turno. Probá con otro horario.');
      // Puede que alguien haya tomado el horario: se actualiza la disponibilidad.
      setPaso('horario');
      setSlotElegido(null);
      cargarSlots(false);
    } finally {
      setReservando(false);
    }
  };

  const tituloEvento = `Turno con ${link?.nombre_profesional ?? 'tu profesional'}`;

  const enlaceGoogleCalendar = () => {
    if (!slotElegido) return '#';
    const inicio = sello(slotElegido.fecha, slotElegido.hora_inicio);
    const fin = sello(slotElegido.fecha, horaFin(slotElegido, duracion));
    const params = new URLSearchParams({ action: 'TEMPLATE', text: tituloEvento, dates: `${inicio}/${fin}` });
    return `https://calendar.google.com/calendar/render?${params.toString()}`;
  };

  const descargarIcs = () => {
    if (!slotElegido) return;
    const lineas = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Manny//Turnos//ES',
      'BEGIN:VEVENT',
      `UID:${sello(slotElegido.fecha, slotElegido.hora_inicio)}-${Date.now()}@manny.com.ar`,
      `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').split('.')[0]}Z`,
      `DTSTART:${sello(slotElegido.fecha, slotElegido.hora_inicio)}`,
      `DTEND:${sello(slotElegido.fecha, horaFin(slotElegido, duracion))}`,
      `SUMMARY:${tituloEvento}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ];
    const url = URL.createObjectURL(new Blob([lineas.join('\r\n')], { type: 'text/calendar;charset=utf-8' }));
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = 'turno.ics';
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    URL.revokeObjectURL(url);
  };

  // ------------------------------------------------------------------ vistas

  const pie = (
    <a
      href="https://www.manny.com.ar"
      target="_blank"
      rel="noopener noreferrer"
      className="mt-8 flex items-center justify-center gap-1.5 text-xs text-slate-400 transition-colors hover:text-slate-600"
    >
      Reservas con
      <img src="/manny-mark.png" alt="" className="h-4 w-auto" />
      <span className="font-semibold text-slate-500">Manny</span>
    </a>
  );

  if (cargandoLink) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-10">
        <div className="mx-auto max-w-xl space-y-5">
          <div className="flex items-center gap-4">
            <div className="skeleton h-14 w-14 !rounded-full" />
            <div className="flex-1 space-y-2">
              <div className="skeleton h-5 w-48" />
              <div className="skeleton h-4 w-32" />
            </div>
          </div>
          <div className="skeleton h-80 !rounded-2xl" />
        </div>
      </div>
    );
  }

  if (linkError || !link) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-10">
        <div className="w-full max-w-md rounded-2xl border border-slate-200/80 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400">
            <Clock className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-xl font-semibold tracking-tight text-slate-900">Este enlace no está disponible</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            {conPunto(linkError ?? 'No pudimos abrir este enlace')} Pedile al consultorio un enlace nuevo para reservar tu turno.
          </p>
        </div>
        {pie}
      </div>
    );
  }

  const especialidad = ESPECIALIDADES[link.especialidad] ?? link.especialidad;

  const encabezado = (
    <header className="flex items-center gap-4">
      <div
        className="flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-full text-lg font-semibold text-white shadow-sm"
        style={{ backgroundImage: 'linear-gradient(135deg, #06b6d4, #3b82f6 55%, #9333ea)' }}
        aria-hidden
      >
        {iniciales(link.nombre_profesional) || 'M'}
      </div>
      <div className="min-w-0">
        <h1 className="truncate text-xl font-semibold tracking-tight text-slate-900">{link.nombre_profesional}</h1>
        <p className="text-sm text-slate-500">
          {especialidad} · Turno de {duracion} minutos
        </p>
      </div>
    </header>
  );

  const grupoHorarios = (titulo: string, lista: SlotDisponible[]) =>
    lista.length > 0 && (
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{titulo}</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {lista.map((slot) => {
            const elegido = slotElegido?.fecha === slot.fecha && slotElegido?.hora_inicio === slot.hora_inicio;
            return (
              <button
                key={`${slot.fecha}-${slot.hora_inicio}`}
                type="button"
                aria-pressed={elegido}
                onClick={() => setSlotElegido(slot)}
                className={`rounded-lg border py-2.5 text-sm font-medium tabular-nums transition-colors ${
                  elegido
                    ? 'border-primary-600 bg-primary-600 text-white shadow-sm'
                    : 'border-slate-200 bg-white text-slate-800 hover:border-primary-400 hover:bg-primary-50'
                }`}
              >
                {horaCorta(slot.hora_inicio)}
              </button>
            );
          })}
        </div>
      </div>
    );

  const pasoHorario = (
    <>
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-slate-900">Elegí día y horario</h2>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setInicioVentana((v) => Math.max(0, v - DIAS_POR_VENTANA))}
            disabled={inicioVentana === 0 || cargandoSlots}
            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-40"
            aria-label="Días anteriores"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setInicioVentana((v) => v + DIAS_POR_VENTANA)}
            disabled={inicioVentana + DIAS_POR_VENTANA >= MAX_DIAS_ADELANTE || cargandoSlots}
            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-40"
            aria-label="Días siguientes"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="no-scrollbar -mx-1 mt-4 flex gap-2 overflow-x-auto px-1 pb-1 pt-1">
        {dias.map((dia) => {
          const fecha = desdeClave(dia);
          const disponible = Boolean(slotsPorDia[dia]?.length);
          const elegido = dia === diaElegido;
          return (
            <button
              key={dia}
              type="button"
              disabled={!disponible || cargandoSlots}
              aria-pressed={elegido}
              onClick={() => {
                setDiaElegido(dia);
                setSlotElegido(null);
              }}
              className={`flex w-14 flex-shrink-0 flex-col items-center rounded-xl border py-2 transition-colors ${
                elegido
                  ? 'border-primary-600 bg-primary-50 text-primary-700 ring-2 ring-primary-500/20'
                  : disponible
                    ? 'border-slate-200 bg-white text-slate-800 hover:border-primary-400'
                    : 'border-transparent bg-slate-50 text-slate-300'
              }`}
            >
              <span className="text-[11px] font-medium uppercase">
                {fecha.toLocaleDateString('es-AR', { weekday: 'short' }).replace('.', '')}
              </span>
              <span className="text-lg font-semibold leading-tight tabular-nums">{fecha.getDate()}</span>
              <span className="text-[11px]">{fecha.toLocaleDateString('es-AR', { month: 'short' }).replace('.', '')}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-5 min-h-[9rem]">
        {cargandoSlots ? (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="skeleton h-10 !rounded-lg" />
            ))}
          </div>
        ) : !hayAlgunHorario ? (
          <div className="rounded-xl bg-slate-50 px-4 py-8 text-center">
            <p className="text-sm font-medium text-slate-900">No hay horarios libres en estos días</p>
            <p className="mt-1 text-sm text-slate-500">Probá con los días siguientes.</p>
          </div>
        ) : (
          <div className="space-y-5">
            {diaElegido && <p className="text-sm font-medium text-slate-700">{diaLargo(diaElegido)}</p>}
            {grupoHorarios('Mañana', manana)}
            {grupoHorarios('Tarde', tarde)}
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={() => {
          setPaso('datos');
          window.scrollTo({ top: 0 });
        }}
        disabled={!slotElegido}
        className="btn-brand mt-6 w-full"
      >
        {slotElegido ? `Continuar con las ${horaCorta(slotElegido.hora_inicio)}` : 'Elegí un horario'}
      </button>
    </>
  );

  const resumenTurno = slotElegido && (
    <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
      <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-white text-primary-600 shadow-sm">
        <Clock className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-slate-900">
          {diaLargo(slotElegido.fecha)}, {horaCorta(slotElegido.hora_inicio)}
        </p>
        <p className="text-xs text-slate-500">
          {duracion} minutos · {link.nombre_profesional}
        </p>
      </div>
      {paso === 'datos' && (
        <button
          type="button"
          onClick={() => setPaso('horario')}
          className="text-sm font-medium text-primary-600 hover:text-primary-700"
        >
          Cambiar
        </button>
      )}
    </div>
  );

  const pasoDatos = (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        reservar();
      }}
    >
      <button
        type="button"
        onClick={() => setPaso('horario')}
        className="-ml-1 mb-3 inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft className="h-4 w-4" />
        Volver
      </button>
      <h2 className="text-base font-semibold text-slate-900">Tus datos</h2>
      <div className="mt-3">{resumenTurno}</div>

      <div className="mt-5 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="nombre" className="form-label">Nombre</label>
            <input id="nombre" className="form-input" value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="given-name" required />
          </div>
          <div>
            <label htmlFor="apellido" className="form-label">Apellido</label>
            <input id="apellido" className="form-input" value={apellido} onChange={(e) => setApellido(e.target.value)} autoComplete="family-name" required />
          </div>
        </div>
        <div>
          <label htmlFor="dni" className="form-label">DNI</label>
          <input id="dni" className="form-input" value={dni} onChange={(e) => setDni(e.target.value)} inputMode="numeric" minLength={7} maxLength={20} required />
        </div>
        <div>
          <label htmlFor="telefono" className="form-label">Celular</label>
          <input id="telefono" type="tel" className="form-input" value={telefono} onChange={(e) => setTelefono(e.target.value)} autoComplete="tel" placeholder="11 2345 6789" maxLength={20} required />
          <p className="mt-1 text-xs text-slate-500">Lo usamos para avisarte antes del turno.</p>
        </div>
        <div>
          <label htmlFor="email" className="form-label">
            Email <span className="font-normal text-slate-400">(opcional)</span>
          </label>
          <input id="email" type="email" className="form-input" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </div>
        <div>
          <label htmlFor="motivo" className="form-label">
            Motivo de la consulta <span className="font-normal text-slate-400">(opcional)</span>
          </label>
          <textarea id="motivo" className="form-input" rows={3} maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
        </div>
      </div>

      <button type="submit" disabled={reservando} className="btn-brand mt-6 w-full">
        {reservando && <Loader2 className="h-4 w-4 animate-spin" />}
        {reservando ? 'Reservando…' : 'Confirmar turno'}
      </button>
    </form>
  );

  const pasoListo = (
    <div className="text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 ring-8 ring-emerald-50/60">
        <Check className="h-7 w-7" strokeWidth={2.5} />
      </div>
      <h2 className="mt-5 text-xl font-semibold tracking-tight text-slate-900">Tu turno quedó reservado</h2>
      <p className="mt-1 text-sm text-slate-600">
        {nombre.trim() ? `${nombre.trim()}, te esperamos.` : 'Te esperamos.'}
      </p>

      <div className="mt-6 text-left">{resumenTurno}</div>

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <a
          href={enlaceGoogleCalendar()}
          target="_blank"
          rel="noopener noreferrer"
          className="btn-secondary flex items-center justify-center gap-2 !rounded-xl"
        >
          <CalendarPlus className="h-4 w-4" />
          Google Calendar
        </a>
        <button type="button" onClick={descargarIcs} className="btn-secondary flex items-center justify-center gap-2 !rounded-xl">
          <Download className="h-4 w-4" />
          Otro calendario
        </button>
      </div>

      <p className="mt-6 text-sm leading-relaxed text-slate-500">
        Vas a recibir un recordatorio antes del turno. Si no podés asistir, avisale al consultorio con tiempo.
      </p>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8 sm:py-12">
      <div className="mx-auto max-w-xl">
        {encabezado}

        {link.mensaje_personalizado && paso !== 'listo' && (
          <p className="mt-5 whitespace-pre-line rounded-xl border border-slate-200/80 bg-white px-4 py-3 text-sm leading-relaxed text-slate-600">
            {link.mensaje_personalizado}
          </p>
        )}

        <main className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-7">
          {paso === 'horario' && pasoHorario}
          {paso === 'datos' && pasoDatos}
          {paso === 'listo' && pasoListo}
        </main>

        {pie}
      </div>
    </div>
  );
}
