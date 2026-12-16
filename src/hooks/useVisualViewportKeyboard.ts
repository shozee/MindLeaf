import { useEffect, useState } from 'react';

export interface ViewportMetrics {
  width: number;
  height: number;
  keyboardInset: number;
}

export function useVisualViewportKeyboard(): ViewportMetrics {
  const [metrics, setMetrics] = useState<ViewportMetrics>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1024,
    height: typeof window !== 'undefined' ? window.innerHeight : 768,
    keyboardInset: 0,
  }));

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const update = () => {
      const vv = window.visualViewport;
      if (vv) {
        const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
        setMetrics({
          width: vv.width,
          height: vv.height,
          keyboardInset: inset > 60 ? inset : 0,
        });
      } else {
        setMetrics({
          width: window.innerWidth,
          height: window.innerHeight,
          keyboardInset: 0,
        });
      }
    };

    update();
    window.addEventListener('resize', update);
    window.visualViewport?.addEventListener('resize', update);
    window.visualViewport?.addEventListener('scroll', update);

    return () => {
      window.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('scroll', update);
    };
  }, []);

  return metrics;
}
