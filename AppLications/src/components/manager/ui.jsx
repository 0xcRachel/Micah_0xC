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
      <div
        className={`sm-toast ${type}${message.includes('\n') ? ' multi' : ''}`}
        style={{ whiteSpace: 'pre-line' }}
      >
        {message}
      </div>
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

// Normalize a Rust/JS error into a toast message.
//
// AppError serialises as { code, message, detail }; `detail` is where the
// useful part lives for elevated-copy failures, so it rides along when it adds
// information the message does not already carry.
//
// Kept multi-line on purpose. Install blockers arrive as a list — "depot
// 1245621 has no manifest, depot 1245622 has no key, …" — and dropping all but
// the first line told the user nothing they could act on. Up to MAX_LINES are
// kept, long toasts stay up longer, and anything past the cap is counted rather
// than silently truncated.
const TOAST_MAX_LINES = 5;

const toastError = (show, prefix, err, ms) => {
  let msg = String(err?.message ?? err ?? 'Unknown error').trim();
  const detail = typeof err?.detail === 'string' ? err.detail.trim() : '';
  if (detail && !msg.includes(detail)) msg = `${msg} (${detail})`;

  const lines = msg
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  let body = lines.slice(0, TOAST_MAX_LINES).join('\n');
  const dropped = lines.length - TOAST_MAX_LINES;
  if (dropped > 0) body += `\n… +${dropped} more`;
  if (body.length > 600) body = `${body.slice(0, 597)}…`;

  const text = prefix ? `${prefix}: ${body}` : body;
  // Long or multi-line toasts need time to read; 6 s is not enough for four
  // depot blockers at 13px. Scale with length, capped so it never sticks.
  const duration = ms ?? Math.min(6000 + text.length * 25, 16000);
  show(text, 'error', duration);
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
