import { useEffect, useState } from 'react';

/** Botão do que não tem volta: o primeiro clique só arma (e desarma sozinho depois de um tempo), o segundo faz. */
export function useArmed(action: () => void): { armed: boolean; press: () => void } {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), 2500);
    return () => clearTimeout(id);
  }, [armed]);
  return { armed, press: () => (armed ? action() : setArmed(true)) };
}
