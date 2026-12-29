import { createContext, useCallback, useContext, useRef, useState } from 'react';

const ToastContext = createContext(() => {});

/** Short confirmation messages in the bottom-right corner. kind: '' | 'ok' | 'bad'. */
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const seq = useRef(0);

  const toast = useCallback((msg, kind = '') => {
    seq.current += 1;
    const id = seq.current;
    setItems((list) => [...list, { id, msg, kind }]);
    setTimeout(() => setItems((list) => list.map((t) => (t.id === id ? { ...t, out: true } : t))), 3400);
    setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), 3900);
  }, []);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div id="toast-root" aria-live="polite">
        {items.map((t) => <div key={t.id} className={`toast ${t.kind}${t.out ? ' out' : ''}`}>{t.msg}</div>)}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
