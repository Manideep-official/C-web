export type NoticeTone = 'info' | 'success' | 'error';

export interface NoticePayload {
  id: number;
  title?: string;
  message: string;
  tone: NoticeTone;
}

type Listener = (notice: NoticePayload | null) => void;

let listener: Listener | null = null;
let counter = 1;

export function subscribeNotice(fn: Listener): () => void {
  listener = fn;
  return () => {
    if (listener === fn) listener = null;
  };
}

export function showNotice(
  message: string,
  options?: { title?: string; tone?: NoticeTone }
) {
  if (!listener) return;
  listener({
    id: counter++,
    title: options?.title,
    message,
    tone: options?.tone || 'info',
  });
}

export function dismissNotice() {
  if (listener) listener(null);
}
