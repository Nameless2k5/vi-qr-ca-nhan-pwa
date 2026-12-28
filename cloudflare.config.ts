import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './worker/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'vi-qr-wallet',
    entrypoint,
    compatibilityDate: '2026-12-28',
    compatibilityFlags: ['nodejs_compat'],
    observability: {
      enabled: true,
      logs: { enabled: true },
      traces: { enabled: true, headSamplingRate: 0.1 },
      issues: { enabled: true },
    },
    assets: {
      runWorkerFirst: ['/api/*'],
    },
    env: {
      DB: bindings.d1({
        id: '03c18794-3e15-4c8e-93c0-054051388707',
        name: 'vi-qr-wallet-db',
      }),
      ASSETS: bindings.assets(),
    },
  },
});
