import { defineConfig } from '@hey-api/openapi-ts';

export default defineConfig({
  input: '../../apps/api/openapi.json',
  output: {
    path: 'src/generated',
    importFileExtension: '.js',
  },
  plugins: ['@hey-api/client-fetch'],
});
