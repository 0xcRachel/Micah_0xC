import React, { useState, useEffect, useRef, useCallback } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';

const Led = ({ on, warn }) => {
  if (on === undefined || on === null) return <span className="sm-led grey" />;
  if (warn) return <span className="sm-led yellow" />;
  return <span className={`sm-led ${on ? 'green' : 'red'}`} />;
};

const Spinner = () => <span className="sm-spinner" aria-label="loading" />;

const Toast = ({ message, type }) =>
  message ? (
    <div className="sm-toast-wrap">
      <div className={`sm-toast ${type}`}>{message}</div>
    </div>
  ) : null;

const useToast = () => {
  const [toast, setToast] = useState(null);
  const timerRef = useRef(null);

  const show = useCallback((msg, type = 'success', ms = 3000) => {
    clearTimeout(timerRef.current);
    setToast({ message: msg, type });
    timerRef.current = setTimeout(() => setToast(null), ms);
  }, []);

  useEffect(() => () => clearTimeout(timerRef.current), []);
  return { toast, show };
};

// Normalize a Rust/JS error into a short, single-line toast message.
// AppError serialises as { code, message, detail }; `detail` is where the
// useful part lives for elevated-copy failures, so it rides along when it adds
// information the message does not already carry.
const toastError = (show, prefix, err, ms = 6000) => {
  let msg = String(err?.message ?? err ?? 'Unknown error').trim();
  const detail = typeof err?.detail === 'string' ? err.detail.trim() : '';
  if (detail && !msg.includes(detail)) msg = `${msg} (${detail})`;
  msg = msg.split('\n')[0];
  if (msg.length > 140) msg = `${msg.slice(0, 137)}…`;
  show(prefix ? `${prefix}: ${msg}` : msg, 'error', ms);
};

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ==================== TAB CONTENT WRAPPER ====================
// Mounts fresh on every tab switch — GSAP fires cleanly each time.
// Light fade+slide only (no scale — avoids blurry text and layout cost).
const TabContent = ({ children }) => {
  const wrapRef = useRef(null);
  useGSAP(() => {
    if (prefersReducedMotion()) return;
    gsap.fromTo(
      wrapRef.current,
      { opacity: 0, y: 10 },
      { opacity: 1, y: 0, duration: 0.26, ease: 'power2.out' }
    );
  }, { scope: wrapRef });
  return <div ref={wrapRef} style={{ height: '100%' }}>{children}</div>;
};

export { Led, Spinner, Toast, useToast, toastError, prefersReducedMotion, TabContent };
