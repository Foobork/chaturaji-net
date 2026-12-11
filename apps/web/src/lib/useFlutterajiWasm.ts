import { useCallback, useEffect, useRef, useState } from 'react';

export interface WasmSearchResult {
  uci: string;
  evals: [number, number, number, number];
  ms: number;
}

export type EngineStatus = 'idle' | 'loading' | 'ready' | 'error';

export function useFlutterajiWasm(enabled: boolean) {
  const workerRef = useRef<Worker | null>(null);
  const nextIdRef = useRef(1);
  const pendingRef = useRef<
    Map<number, { resolve: (res: WasmSearchResult) => void; reject: (err: Error) => void }>
  >(new Map());

  const [status, setStatus] = useState<EngineStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [nnueLoaded, setNnueLoaded] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    if (workerRef.current) return;

    setStatus('loading');
    setError(null);

    const worker = new Worker(new URL('../workers/flutteraji.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data;
      if (msg.type === 'ready') {
        setNnueLoaded(Boolean(msg.nnueLoaded));
        setStatus('ready');
      } else if (msg.type === 'error') {
        setError(msg.message ?? 'Engine error');
        setStatus('error');
      } else if (msg.type === 'search_result') {
        const p = pendingRef.current.get(msg.id);
        if (p) {
          pendingRef.current.delete(msg.id);
          p.resolve({ uci: msg.uci, evals: msg.evals, ms: msg.ms });
        }
      } else if (msg.type === 'search_error') {
        const p = pendingRef.current.get(msg.id);
        if (p) {
          pendingRef.current.delete(msg.id);
          p.reject(new Error(msg.message ?? 'Search failed'));
        }
      }
    };

    worker.onerror = (e) => {
      setError(e.message || 'Worker error');
      setStatus('error');
    };

    const base = new URL(import.meta.env.BASE_URL, window.location.href).href;
    worker.postMessage({
      type: 'init',
      wasmJsUrl: `${base}engine/chaturaji.mjs`,
      nnueUrl: `${base}engine/gen16.nnue`,
    });

    return () => {
      for (const p of pendingRef.current.values()) {
        p.reject(new Error('Worker terminated'));
      }
      pendingRef.current.clear();
      worker.terminate();
      workerRef.current = null;
      setStatus('idle');
    };
  }, [enabled]);

  const search = useCallback((fen: string, iterations: number): Promise<WasmSearchResult> => {
    return new Promise((resolve, reject) => {
      const worker = workerRef.current;
      if (!worker) {
        reject(new Error('WASM engine is not running'));
        return;
      }
      const id = nextIdRef.current++;
      pendingRef.current.set(id, { resolve, reject });
      worker.postMessage({ type: 'search', id, fen, iterations });
    });
  }, []);

  return { status, error, nnueLoaded, search };
}
