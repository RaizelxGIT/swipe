import { useEffect, useRef } from 'react';
import Icon from './Icons.jsx';

// A bottom sheet on phones, a centred dialog on desktop. Locks page scroll, closes on Esc or a tap outside.
export default function Sheet({ title, onClose, children, footer, compact }) {
  const ref = useRef(null);
  useEffect(() => {
    document.body.classList.add('lock');
    const key = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    ref.current?.focus();
    return () => { document.body.classList.remove('lock'); window.removeEventListener('keydown', key); };
  }, [onClose]);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className={`sheet${compact ? ' compact' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <div className="grab" />
        <header><h2>{title}</h2><button type="button" aria-label="Close" onClick={onClose}><Icon name="close" /></button></header>
        <div className="sb">{children}</div>
        {footer ? <footer>{footer}</footer> : null}
      </div>
    </>
  );
}
