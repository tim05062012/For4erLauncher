type RawResult = { ok: true; data: any } | { ok: false; error: string; code?: string };

declare global {
  interface Window {
    for4er: Record<string, (...args: any[]) => any>;
  }
}

export class ApiError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}

/** Вызов IPC-метода main-процесса; при ошибке бросает ApiError. */
export async function call<T = any>(method: string, ...args: any[]): Promise<T> {
  const fn = window.for4er && window.for4er[method];
  if (!fn) throw new ApiError(`Метод ${method} недоступен`);
  const res: RawResult = await fn(...args);
  if (!res) throw new ApiError('Нет ответа от лаунчера');
  if (!res.ok) throw new ApiError(res.error || 'Неизвестная ошибка', res.code);
  return res.data as T;
}

/** Подписка на события main-процесса. Возвращает функцию отписки. */
export function on(
  event: 'task:event' | 'auth:event' | 'game:state' | 'window:state' | 'update:state' | 'instances:changed',
  cb: (payload: any) => void
): () => void {
  if (!window.for4er || typeof window.for4er.on !== 'function') return () => {};
  return window.for4er.on(event, cb);
}

export function errMessage(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) return String((e as any).message);
  return String(e);
}
