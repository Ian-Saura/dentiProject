import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import api, { errorYaAvisado } from '@/services/api';
import { mensajeDeError } from '@/utils/errores';
import AuthShell from '@/components/auth/AuthShell';

const ForgotPasswordPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState((location.state as { email?: string } | null)?.email ?? '');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    try {
      await api.post('/auth/forgot-password', { email: email.trim() });
      // El email viaja en el estado de la navegación, no en la URL.
      navigate('/reset-password', { state: { email: email.trim() } });
    } catch (error) {
      if (!errorYaAvisado(error)) {
        toast.error(mensajeDeError(error, 'No pudimos procesar el pedido. Probá de nuevo en un momento.'));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="Recuperá tu contraseña"
      subtitle="Escribí el email de tu cuenta y te mandamos un código de 6 dígitos para elegir una nueva."
      footer={
        <Link to="/login" className="font-semibold text-primary-600 hover:text-primary-700">
          Volver a ingresar
        </Link>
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
        <button type="submit" disabled={loading || !email} className="btn-brand w-full !mt-6">
          {loading ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" />
              Enviando…
            </>
          ) : (
            'Enviarme el código'
          )}
        </button>
      </form>
    </AuthShell>
  );
};

export default ForgotPasswordPage;
