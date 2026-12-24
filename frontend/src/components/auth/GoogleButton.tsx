import React, { useEffect, useRef, useState } from 'react';
import { GoogleLogin, CredentialResponse } from '@react-oauth/google';

interface GoogleButtonProps {
  onSuccess: (response: CredentialResponse) => void;
  onError: () => void;
  text?: 'signin_with' | 'signup_with' | 'continue_with';
}

/**
 * Botón de Google que ocupa todo el ancho disponible.
 * El botón oficial solo acepta el ancho en píxeles, así que se mide el contenedor.
 */
const GoogleButton: React.FC<GoogleButtonProps> = ({ onSuccess, onError, text = 'continue_with' }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () => setWidth(Math.min(400, Math.max(200, Math.floor(element.clientWidth))));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={containerRef} className="flex min-h-[44px] w-full justify-center">
      {width !== null && (
        <GoogleLogin
          key={width}
          onSuccess={onSuccess}
          onError={onError}
          text={text}
          shape="rectangular"
          size="large"
          theme="outline"
          logo_alignment="center"
          width={String(width)}
        />
      )}
    </div>
  );
};

export default GoogleButton;
