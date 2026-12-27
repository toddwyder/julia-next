'use client';

import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from 'react';

// A box as tall as its text, so a long recipe is read down the page and never
// scrolled inside a small window.
export default function GrowingBox(props: ComponentPropsWithoutRef<'textarea'>) {
  const box = useRef<HTMLTextAreaElement>(null);
  const fit = () => {
    const element = box.current;
    if (!element) return;
    // Measuring shortens the page for a moment, which can move it under the reader.
    const top = window.scrollY;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight + element.offsetHeight - element.clientHeight}px`;
    if (window.scrollY !== top) window.scrollTo(0, top);
  };
  useLayoutEffect(() => {
    fit();
    document.fonts?.ready.then(fit);
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return <textarea ref={box} rows={3} {...props} onInput={event => { fit(); props.onInput?.(event); }} />;
}
