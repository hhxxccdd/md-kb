export const API_ORIGIN = import.meta.env.VITE_API_ORIGIN === 'same-origin'
  ? window.location.origin
  : import.meta.env.VITE_API_ORIGIN || 'http://localhost:3000';
