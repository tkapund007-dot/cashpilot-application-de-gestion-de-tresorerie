import type { Config } from 'tailwindcss';
export default {
  darkMode: 'class',
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'] },
      colors: {
        navy: { 50: '#eef2fa', 100: '#d5def0', 200: '#aebfe1', 300: '#7f97cb', 400: '#5371b2', 500: '#365497', 600: '#27407a', 700: '#1e3264', 800: '#16264d', 900: '#0f1b38', 950: '#0a1226' },
        emerald: { 50: '#ecfdf5', 100: '#d1fae5', 500: '#10b981', 600: '#059669', 700: '#047857' },
        gold: { 100: '#f7efd9', 300: '#e3c77f', 500: '#c9a14a', 600: '#a9842f', 700: '#86671f' },
      },
    },
  },
  plugins: [],
} satisfies Config;
