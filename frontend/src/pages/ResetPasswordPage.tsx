import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import api, { errorYaAvisado } from '@/services/api';
import { mensajeDeError } from '@/utils/errores';
import AuthShell from '@/components/auth/AuthShell';
import PasswordField, { isPasswordValid } from '@/components/auth/PasswordField';

// El backend manda como máximo un código por minuto.
const ESPERA_ENTRE_CODIGOS = 60;

const ResetPasswordPage: React.FC = () => {
  const location = useLocation();
  const emailInicial = (location.state as { email?: string } | null)?.email ?? '';

  const [email, setEmail] = useState(emailInicial);
  const [codigo, setCodigo] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [errorCodigo, setErrorCodigo] = useState('');
  const [reenviando, setReenviando] = useState(false);
  // Si viene de pedir el código, acaba de salir uno.
  const [espera, setEspera] = useState(emailInicial ? ESPERA_ENTRE_CODIGOS : 0);

  useEffect(() => {
    if (espera <= 0) return;
    const timer = setTimeout(() => setEspera(espera - 1), 1000);
    return () => clearTimeout(timer);
  }, [espera]);

  const puedeEnviar = email.trim() !== '' && codigo.length === 6 && isPasswordValid(password);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!puedeEnviar) return;
    setLoading(true);
    setErrorCodigo('');
    try {
      await api.post('/auth/reset-password', {
        email: email.trim(),
        reset_code: codigo,
        new_password: password,
      });
      setSuccess(true);
    } catch (error: any) {
      if (errorYaAvisado(error)) return;
      if (error.response?.status === 400) {
        setErrorCodigo(mensajeDeError(error, 'Código inválido o expirado'));
      } else {
        toast.error(mensajeDeError(error, 'No pudimos cambiar la contraseña. Probá de nuevo.'));
      }
    } finally {
      setLoading(false);
    }
  };

  const pedirOtroCodigo = async () => {
    setReenviando(true);
    try {
      await api.post('/auth/forgot-password', { email: email.trim() });
      setCodigo('');
      setErrorCodigo('');
      setEspera(ESPERA_ENTRE_CODIGOS);
      toast.success('Si el email tiene una cuenta, te mandamos un código nuevo. Usá siempre el último.');
    } catch (error) {
      if (!errorYaAvisado(error)) {
        toast.error(mensajeDeError(error, 'No pudimos mandar otro código. Probá de nuevo en un momento.'));
      }
    } finally {
      setReenviando(false);
    }
  };

  if (success) {
    return (
      <AuthShell title="Contraseña actualizada" subtitle="Ya podés ingresar con tu contraseña nueva.">
        <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-5 w-5 flex-shrink-0" />
          El cambio quedó guardado.
        </div>
        <Link to="/login" className="btn-brand mt-6 w-full">
          Ingresar
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Elegí una contraseña nueva"
      subtitle={
        emailInicial
          ? 'Si el email tiene una cuenta, en unos segundos te llega un código de 6 dígitos. Vence en 15 minutos.'
          : 'Ingresá el código de 6 dígitos que te mandamos por email. Vence en 15 minutos.'
      }
      footer={
        <>
          ¿No te llegó? Revisá el correo no deseado.{' '}
          {espera > 0 ? (
            <span>Podés pedir otro código en {espera} s.</span>
          ) : email.trim() ? (
            <button
              type="button"
              onClick={pedirOtroCodigo}
              disabled={reenviando || loading}
              className="font-semibold text-primary-600 hover:text-primary-700 disabled:opacity-60"
            >
              {reenviando ? 'Enviando…' : 'Pedí otro código'}
            </button>
          ) : (
            <Link to="/forgot-password" className="font-semibold text-primary-600 hover:text-primary-700">
              Pedí otro código
            </Link>
          )}
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="email" className="form-label">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            required
            className="form-input"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={loading}
          />
        </div>

        <div>
          <label htmlFor="codigo" className="form-label">
            Código
          </label>
          <input
            id="codigo"
            name="one-time-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            required
            className="form-input text-center font-mono text-xl tracking-[0.5em]"
            placeholder="······"
            value={codigo}
            onChange={(event) => setCodigo(event.target.value.replace(/\D/g, '').slice(0, 6))}
            disabled={loading}
            aria-invalid={errorCodigo !== ''}
          />
          {errorCodigo && (
            <div role="alert" className="mt-2 flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
              <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
              <span>
                {errorCodigo}. Revisá los 6 números. Después de 5 intentos el código deja de servir y tenés que pedir
                otro.
              </span>
            </div>
          )}
        </div>

        <PasswordField
          id="new-password"
          label="Contraseña nueva"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          showRules
          disabled={loading}
        />

        <button type="submit" disabled={loading || !puedeEnviar} className="btn-brand w-full !mt-6">
          {loading ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" />
              Guardando…
            </>
          ) : (
            'Guardar contraseña'
          )}
        </button>
      </form>
    </AuthShell>
  );
};

export default ResetPasswordPage;
