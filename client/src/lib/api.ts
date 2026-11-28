import axios, { AxiosError } from 'axios';

export const api = axios.create({ baseURL: '/api', withCredentials: true, timeout: 60000 });

const SERVER_DOWN = 'Cannot reach the server. It may still be starting up – wait a moment and try again.';

export function errorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (err instanceof AxiosError) {
    const data = err.response?.data as { message?: string } | undefined;
    if (data && typeof data === 'object' && data.message) return data.message;
    if (err.code === 'ECONNABORTED') return 'The request took too long. Please try again.';
    if (!err.response) return SERVER_DOWN;
    // No JSON message: the API itself did not answer. The Vite dev proxy
    // replies 502/504 with an empty body when the backend is down or still starting.
    const status = err.response.status;
    if (status === 502 || status === 504) return SERVER_DOWN;
    if (status === 503) return 'The service is temporarily unavailable. Please try again in a moment.';
    if (status === 429) return 'Too many requests. Please wait a moment and try again.';
    if (status >= 500) return `The server had a problem (error ${status}). Please try again.`;
  }
  return fallback;
}

/** Downloads a private file (cookie-authenticated) and saves it with its name. */
export async function downloadFile(url: string, filename: string) {
  const res = await api.get(url, { responseType: 'blob' });
  const href = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 2000);
}

export async function openPdf(url: string) {
  const res = await api.get(url, { responseType: 'blob' });
  const href = URL.createObjectURL(new Blob([res.data as Blob], { type: 'application/pdf' }));
  window.open(href, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}
