import { defineConfig } from '@neon/config/v1'

export default defineConfig({
  buckets: { warnox: { access: 'private' } },
  functions: {
    rpc: {
      name: 'WARNOX API',
      source: './functions/rpc.ts',
      env: { APP_SECRET: { value: process.env.APP_SECRET, required: true } },
    },
  },
})
