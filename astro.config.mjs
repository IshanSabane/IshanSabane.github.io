// @ts-check
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import mdx from '@astrojs/mdx';

// https://astro.build/config
export default defineConfig({
  site: 'https://ishansabane.github.io',
  base: '/',
  output: 'static',
  integrations: [react(), mdx()],
  prefetch: true,
  redirects: {
    '/projects': '/academic-projects',
    '/projects/[id]': '/academic-projects/[id]',
    '/experience': '/work-experience',
  },
});
