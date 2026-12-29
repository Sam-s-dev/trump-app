import { defineConfig } from '@neon/config/v1'

export default defineConfig({
  buckets: { warnox: { access: 'private' } },
  functions: {
    app: {
      name: 'WARNOX',
      source: './functions/app.ts',
      env: { APP_SECRET: { value: process.env.APP_SECRET, required: true } },
    },
  },
})
