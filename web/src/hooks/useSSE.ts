// useSSE — langganan Server-Sent Events generik lewat fetch (bukan EventSource)
// supaya header Authorization dan body POST ikut terkirim. Bukan khusus
// logging: bisa dipakai untuk chat streaming, live tail, notifikasi, dsb.
//
// Desain:
// - `enabled` sebagai saklar. `path`/`method`/`body` berubah -> koneksi lama
//   abort dan sambung dengan request baru.
// - `onEvent` & `parse` disimpan di ref, jadi callback baru tiap render tidak
//   memicu reconnect.
// - `onMessage` menerima setiap pesan mentah (event + data). Kalau tidak
//   disediakan, tiap data di-parse (default JSON.parse) lalu masuk `messages`.
//   Event tanpa data (mis. `ready`, heartbeat) dilewati untuk `messages`.
// - Putus (server restart/jaringan) -> tunggu `retryMs` lalu sambung lagi
//   selama `enabled` true. `retry: false` mematikan itu.
// - `messages` menampung maksimal `limit` item; baru ditaruh di depan
//   (`prepend`) atau belakang (`append`). `last` selalu pesan terakhir.
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, streamSSE } from "@/lib/apiClient";
import { getCredential } from "@/lib/credentials";

export type SSEStatus = "idle" | "connecting" | "open" | "retrying" | "error";

export interface UseSSEOptions<T> {
  /** Path SSE, mis. '/v1/logging/stream' atau '/v1/chat/completions'. */
  path: string;
  /** Metode HTTP. POST dipakai untuk endpoint streaming yang butuh body. */
  method?: "GET" | "POST";
  /** Body request (POST). Objek di-JSON.stringify otomatis. */
  body?: unknown;
  /** Header tambahan; Authorization ditambahkan otomatis dari API key. */
  headers?: Record<string, string>;
  /** Filter nama event yang masuk ke `messages`. Kosong = semua event data. */
  event?: string;
  /** Aktifkan koneksi. Default true. */
  enabled?: boolean;
  /** Jumlah maksimal pesan yang ditampung. Default 100. 0 = tanpa batas. */
  limit?: number;
  /** Taruh pesan baru di depan (default) atau belakang. */
  order?: "prepend" | "append";
  /** Jeda sebelum menyambung ulang setelah putus, ms. Default 3000. */
  retryMs?: number;
  /** Matikan reconnect otomatis (mis. stream chat sekali pakai). */
  retry?: boolean;
  /** Pengurai data; default JSON.parse. */
  parse?: (data: string) => T;
  /** Dipanggil untuk setiap pesan mentah sebelum parse. */
  onEvent?: (event: string, data: string) => void;
  /** Handler pesan: menggantikan buffer bawaan bila diisi. */
  onMessage?: (event: string, data: string) => void;
}

export interface UseSSEResult<T> {
  /** Pesan yang sudah di-parse, sesuai `order` dan `limit`. */
  messages: T[];
  /** Pesan terakhir yang di-parse, atau null. */
  last: T | null;
  status: SSEStatus;
  /** Pesan error terakhir; null saat sehat. */
  error: string | null;
  /** Kosongkan buffer `messages`. */
  clear: () => void;
  /** Tutup koneksi dan ubah status ke idle. */
  close: () => void;
  /** Buka/sambung ulang koneksi. */
  open: () => void;
}

const parseJSON = (s: string) => JSON.parse(s) as unknown;

export function useSSE<T>({
  path,
  method = "GET",
  body,
  headers,
  event,
  enabled = true,
  limit = 100,
  order = "prepend",
  retryMs = 3000,
  retry = true,
  parse,
  onEvent,
  onMessage,
}: UseSSEOptions<T>): UseSSEResult<T> {
  const [messages, setMessages] = useState<T[]>([]);
  const [status, setStatus] = useState<SSEStatus>(
    enabled ? "connecting" : "idle",
  );
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(enabled);

  // Callback & config stabil via ref: tidak memicu reconnect saat berubah.
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;
  const parseRef = useRef(parse ?? (parseJSON as (data: string) => T));
  parseRef.current = parse ?? (parseJSON as (data: string) => T);
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const headersRef = useRef(headers);
  headersRef.current = headers;

  // Stringify body di luar effect supaya perubahan objek inline tidak
  // memicu reconnect tiap render; hanya isi yang berubah yang berpengaruh.
  const bodyKey =
    body === undefined
      ? ""
      : typeof body === "string"
        ? body
        : JSON.stringify(body);
  const headersKey = headers ? JSON.stringify(headers) : "";

  const push = useCallback(
    (value: T) => {
      setMessages((prev) => {
        const next = order === "prepend" ? [value, ...prev] : [...prev, value];
        return limit > 0 && next.length > limit ? next.slice(0, limit) : next;
      });
    },
    [order, limit],
  );

  useEffect(() => {
    if (!open) {
      setStatus("idle");
      return;
    }
    const ctrl = new AbortController();
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;

    const scheduleRetry = () => {
      if (!retry) {
        setStatus("error");
        return;
      }
      setStatus("retrying");
      retryTimer = setTimeout(() => {
        if (!disposed) void run();
      }, retryMs);
    };

    const run = async () => {
      setStatus("connecting");
      setError(null);
      try {
        await streamSSE(
          path,
          (name, data) => {
            if (disposed) return;
            onEventRef.current?.(name, data);
            if (onMessageRef.current) {
              onMessageRef.current(name, data);
              return;
            }
            if (event && name !== event) return;
            if (!data) return;
            let parsed: T;
            try {
              parsed = parseRef.current(data);
            } catch {
              return; // data non-JSON (mis. [DONE]) diabaikan
            }
            push(parsed);
          },
          ctrl.signal,
          {
            method,
            body: bodyRef.current === undefined ? undefined : bodyKey,
            headers: headersRef.current,
          },
        );
        // Server menutup stream tanpa error: sambung lagi bila retry aktif.
        if (!disposed) scheduleRetry();
      } catch (e) {
        const err = e as Error;
        if (disposed || err.name === "AbortError") return;
        setError(err instanceof ApiError ? err.message : err.message);
        scheduleRetry();
      }
    };

    setStatus("open");
    void run();

    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      ctrl.abort();
    };
  }, [path, open, method, event, retry, retryMs, bodyKey, headersKey, push]);

  const clear = useCallback(() => setMessages([]), []);
  const close = useCallback(() => setOpen(false), []);
  const openFn = useCallback(() => setOpen(true), []);

  return {
    messages,
    last: messages[0] ?? null,
    status,
    error,
    clear,
    close,
    open: openFn,
  };
}

/** Header JSON + Authorization, siap dipakai `streamSSE`. */
export function sseAuthHeaders(
  extra?: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "text/event-stream",
    ...extra,
  };
  const key = getCredential();
  if (key) headers["Authorization"] = `Bearer ${key}`;
  return headers;
}
