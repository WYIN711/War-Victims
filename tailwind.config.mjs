/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{astro,html,js,jsx,md,mdx,svelte,ts,tsx,vue}'],
  theme: {
    extend: {
      colors: {
        surface: '#ffffff',
        border: '#ddd8d2',
        'border-light': '#eae6e1',
        accent: '#7a6b5d',
        'accent-warm': '#b8926a',
      },
      fontFamily: {
        serif: ['"Playfair Display"', 'Georgia', 'Cambria', 'serif'],
        sans: ['"Source Sans 3"', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
      },
      backgroundColor: {
        base: '#f5f3f0',
      },
      textColor: {
        primary: '#1a1713',
        muted: '#5c554c',
        dim: '#9a928a',
      },
    },
  },
  plugins: [],
};
