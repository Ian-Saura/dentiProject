import React, { useState } from 'react';
import { Check, Eye, EyeOff } from 'lucide-react';

export const PASSWORD_RULES = [
  { id: 'length', label: '8 caracteres', test: (value: string) => value.length >= 8 },
  { id: 'upper', label: 'Una mayúscula', test: (value: string) => /[A-Z]/.test(value) },
  { id: 'lower', label: 'Una minúscula', test: (value: string) => /[a-z]/.test(value) },
  { id: 'digit', label: 'Un número', test: (value: string) => /\d/.test(value) },
];

export const isPasswordValid = (value: string) => PASSWORD_RULES.every((rule) => rule.test(value));

interface PasswordFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'current-password' | 'new-password';
  /** Muestra los requisitos y los va tildando mientras se escribe. */
  showRules?: boolean;
  disabled?: boolean;
  labelAction?: React.ReactNode;
}

const PasswordField: React.FC<PasswordFieldProps> = ({
  id,
  label,
  value,
  onChange,
  autoComplete,
  showRules = false,
  disabled,
  labelAction,
}) => {
  const [visible, setVisible] = useState(false);

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <label htmlFor={id} className="block text-sm font-medium text-gray-700">
          {label}
        </label>
        {labelAction}
      </div>
      <div className="relative">
        <input
          id={id}
          name={id}
          type={visible ? 'text' : 'password'}
          required
          autoComplete={autoComplete}
          className="form-input pr-11"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
        />
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-400 hover:text-gray-600"
          aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
        >
          {visible ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
        </button>
      </div>
      {showRules && (
        <ul className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1.5">
          {PASSWORD_RULES.map((rule) => {
            const ok = rule.test(value);
            return (
              <li
                key={rule.id}
                className={`flex items-center gap-1.5 text-xs transition-colors ${ok ? 'text-emerald-600' : 'text-gray-500'}`}
              >
                <span
                  className={`flex h-3.5 w-3.5 items-center justify-center rounded-full ${
                    ok ? 'bg-emerald-100' : 'bg-gray-100'
                  }`}
                >
                  {ok && <Check className="h-2.5 w-2.5" strokeWidth={3.5} />}
                </span>
                {rule.label}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export default PasswordField;
