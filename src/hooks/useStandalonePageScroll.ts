import { useEffect } from 'react';

/**
 * Lets a standalone public page (no CRM Layout) scroll normally.
 *
 * index.css sets `overflow-x: hidden` + `overscroll-behavior-y: none` on
 * html/body for the dashboard. That makes <body> its own scroll container and
 * stops wheel/trackpad scrolling from chaining up to the viewport, so a
 * full-height public page cannot be scrolled with the mouse on desktop and
 * feels stuck on mobile. Override for the lifetime of the page.
 */
export function useStandalonePageScroll() {
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    html.style.overflowX = 'visible';
    html.style.maxWidth = '';
    body.style.overflowX = 'visible';
    body.style.maxWidth = '';
    body.style.overscrollBehaviorY = 'auto';
    return () => {
      html.style.overflowX = '';
      html.style.maxWidth = '';
      body.style.overflowX = '';
      body.style.maxWidth = '';
      body.style.overscrollBehaviorY = '';
    };
  }, []);
}
