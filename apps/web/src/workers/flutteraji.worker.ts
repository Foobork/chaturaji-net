/// <reference lib="webworker" />

interface WasmModule {
  ccall: (
    ident: string,
    returnType: string | null,
    argTypes: string[],
    args: unknown[]
  ) => unknown;
  FS: {
    writeFile: (path: string, data: Uint8Array) => void;
  };
}

type WorkerRequest =
  | { type: 'init'; nnueUrl: string; wasmJsUrl: string }
  | { type: 'search'; id: number; fen: string; iterations: number };

let mod: WasmModule | null = null;
let engineHandle: number | null = null;
let nnueLoaded = false;

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'init') {
    try {
      const factoryMod = await import(/* @vite-ignore */ msg.wasmJsUrl);
      const createModule = factoryMod.default as (opts?: Record<string, unknown>) => Promise<WasmModule>;
      mod = await createModule({
        locateFile: (path: string) => {
          const base = msg.wasmJsUrl.slice(0, msg.wasmJsUrl.lastIndexOf('/') + 1);
          return base + path;
        },
      });

      engineHandle = Number(mod.ccall('engine_create', 'number', [], []));
      if (!engineHandle) {
        throw new Error('engine_create returned null');
      }

      if (msg.nnueUrl) {
        const resp = await fetch(msg.nnueUrl);
        if (!resp.ok) {
          throw new Error(`Failed to fetch NNUE (${resp.status}): ${msg.nnueUrl}`);
        }
        const bytes = new Uint8Array(await resp.arrayBuffer());
        mod.FS.writeFile('/gen16.nnue', bytes);
        const ok = Number(
          mod.ccall('engine_load_nnue', 'number', ['number', 'string'], [engineHandle, '/gen16.nnue'])
        );
        if (!ok) {
          throw new Error('engine_load_nnue failed inside WASM');
        }
        nnueLoaded = true;
      }

      self.postMessage({ type: 'ready', nnueLoaded });
    } catch (err) {
      self.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to initialize WASM engine',
      });
    }
    return;
  }

  if (msg.type === 'search') {
    if (!mod || !engineHandle) {
      self.postMessage({ type: 'search_error', id: msg.id, message: 'Engine not initialized' });
      return;
    }

    try {
      const t0 = performance.now();
      const ok = Number(
        mod.ccall('engine_set_position', 'number', ['number', 'string'], [engineHandle, msg.fen])
      );
      if (!ok) {
        throw new Error(`Engine rejected FEN: ${msg.fen}`);
      }

      mod.ccall('engine_search', null, ['number', 'number'], [engineHandle, msg.iterations]);
      const uci = String(
        mod.ccall('engine_get_best_move', 'string', ['number'], [engineHandle]) ?? 'resign'
      );
      const evals = [0, 1, 2, 3].map((p) =>
        Number(mod!.ccall('engine_get_eval', 'number', ['number', 'number'], [engineHandle, p]))
      );
      const ms = Math.round(performance.now() - t0);

      self.postMessage({ type: 'search_result', id: msg.id, uci, evals, ms });
    } catch (err) {
      self.postMessage({
        type: 'search_error',
        id: msg.id,
        message: err instanceof Error ? err.message : 'Search failed',
      });
    }
  }
};
