import { fmtBytes } from "@/components/ui/format";
import type { LogEntry } from "@/lib/apiTypes";

/**
 * Plain-language reading of one request's HTTP status for the log detail
 * page: the canonical reason phrase, what the status means, likely causes,
 * short facts read from the fields this entry actually recorded, and what to
 * do next. Only entries that actually failed get an explanation.
 */
export interface StatusExplanation {
  reason: string;
  /** Client errors blame the request; server errors blame us or upstream. */
  klass: "client" | "server";
  summary: string;
  causes: string[];
  hints: string[];
  advice: string;
}

const REASONS: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  408: "Request Timeout",
  409: "Conflict",
  410: "Gone",
  413: "Payload Too Large",
  415: "Unsupported Media Type",
  422: "Unprocessable Entity",
  429: "Too Many Requests",
  499: "Client Closed Request",
  500: "Internal Server Error",
  501: "Not Implemented",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

const SUMMARIES: Record<number, string> = {
  400: "Request ditolak karena isinya tidak valid.",
  401: "Request tidak membawa kredensial yang sah.",
  403: "Kredensial dikenali, tapi aksinya tidak diizinkan.",
  404: "Yang diminta tidak ada di server ini.",
  408: "Request tidak selesai: waktu habis atau koneksi dibatalkan.",
  409: "Aksi bentrok dengan state server saat ini.",
  410: "Resource ini sudah tidak tersedia lagi.",
  413: "Body request terlalu besar.",
  422: "Request terbaca, tapi tidak bisa diproses apa adanya.",
  429: "Terlalu banyak request atau kuota habis.",
  500: "Server gagal saat memproses request.",
  501: "Server belum mengimplementasi fitur ini.",
  502: "Provider upstream memberi respons yang gagal.",
  503: "Layanan sementara tidak bisa melayani request.",
  504: "Upstream terlalu lama menjawab.",
};

const CAUSES: Record<number, string[]> = {
  400: [
    "Body request tidak valid: JSON rusak atau field wajib hilang",
    "Model atau parameter tidak dikenal provider",
    "Model tidak mendukung fitur yang diminta (tools, multimodal)",
  ],
  401: ["API key tidak dikirim atau sudah tidak berlaku"],
  403: [
    "Key valid tapi tidak punya akses ke endpoint ini (mis. aksi admin)",
    "Provider atau model sedang dinonaktifkan",
  ],
  404: [
    "Model tidak ditemukan: salah ketik, tidak terdaftar, atau disembunyikan",
    "ID log atau route tidak ada di server",
  ],
  408: [
    "Klien memutus koneksi atau timeout sebelum respons selesai",
    "Upstream provider tidak menjawab dalam batas waktu",
    "Stream berhenti di tengah jalan",
  ],
  409: [
    "Perubahan bentrok dengan state server saat ini (mis. setelan terkunci)",
  ],
  410: ["Body log sudah di luar retensi 1000 request terbaru"],
  413: ["Body request melebihi batas ukuran server"],
  422: [
    "Konteks melebihi batas model (context_length_exceeded)",
    "Parameter valid JSON tapi tidak bisa diproses",
  ],
  429: [
    "Semua akun provider untuk model ini kena rate limit atau kuota habis",
    "Combo kehabisan member yang masih tersedia",
  ],
  500: [
    "Kesalahan internal gateway",
    "Provider mengembalikan error yang tidak terklasifikasi",
  ],
  501: ["Fitur belum diimplementasi server"],
  502: [
    "Provider upstream gagal atau mengembalikan respons tidak valid",
    "Kredensial provider ditolak atau tidak punya akses",
  ],
  503: [
    "Tidak ada provider yang bisa dipakai untuk model atau combo ini",
    "Layanan sementara tidak tersedia",
  ],
  504: ["Upstream tidak menjawab tepat waktu"],
};

const CLIENT_FALLBACK_CAUSES = [
  "Request ditolak sebelum diproses provider",
  "Periksa parameter, model, dan kredensial request",
];

const SERVER_FALLBACK_CAUSES = [
  "Kesalahan di gateway atau provider upstream",
  "Biasanya sementara: ulangi request sekali lagi",
];

export function statusReason(status: number): string {
  return REASONS[status] ?? (status >= 500 ? "Server Error" : "Client Error");
}

/** Returns null for successful (or unrecorded) requests. */
export function explainStatus(e: LogEntry): StatusExplanation | null {
  const status = e.status;
  if (!status || status < 400) return null;
  const klass: StatusExplanation["klass"] =
    status >= 500 ? "server" : "client";
  return {
    reason: statusReason(status),
    klass,
    summary:
      SUMMARIES[status] ??
      (klass === "server"
        ? "Server gagal melayani request ini."
        : "Request ditolak server."),
    causes:
      CAUSES[status] ??
      (klass === "server" ? SERVER_FALLBACK_CAUSES : CLIENT_FALLBACK_CAUSES),
    hints: hintsFor(e),
    advice: adviceFor(status, klass),
  };
}

/** Facts read straight from the recorded fields, never guesses. */
function hintsFor(e: LogEntry): string[] {
  const hints: string[] = [];
  const noTokens =
    e.usage.completion_tokens === 0 &&
    e.usage.prompt_tokens === 0 &&
    !e.ttft_ms;
  if (noTokens) {
    hints.push(
      "Tidak ada token yang terkirim: request gagal sebelum respons mulai.",
    );
  }
  const requestBytes = e.request_bytes ?? 0;
  if (requestBytes >= 100_000 && (e.response_bytes ?? 0) === 0) {
    hints.push(
      `Server sudah menerima ${fmtBytes(requestBytes)} body request, tapi respons yang kembali kosong.`,
    );
  }
  if (e.status === 408 && e.stream) {
    hints.push(
      "Request ini stream: klien yang memutus koneksi atau timeout di SDK juga tercatat sebagai 408.",
    );
  }
  return hints;
}

function adviceFor(status: number, klass: "client" | "server"): string {
  if (status === 408) {
    return "Kalau klien menunggu terlalu lama, naikkan timeout di sisi klien; kalau upstream yang lambat, ulangi request.";
  }
  if (status === 429) {
    return "Tunggu jendela limit reset, atau pindah ke provider atau model lain.";
  }
  if (klass === "server") {
    return "Ulangi sekali; kalau statusnya sama, cek kondisi provider di halaman Providers.";
  }
  return "Perbaiki request dulu: mengulang body yang sama akan ditolak lagi.";
}
