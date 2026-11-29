/**
 * ============================================================================
 * MODUL KLIEN API & MANAJEMEN STATE TRANSAKSI (GOOGLE APPS SCRIPT WEB APP)
 * ============================================================================
 * Acuan Teknis : 02_ARCH_MasterWebFormulir_v0.1_20261129.md (Section 3.3 & 5)
 * Dependensi   : Nol (ES6+ Modules, Fetch API, AbortController, Web Crypto API)
 * ============================================================================
 */

const TX_STATE_KEY = 'mwf_tx_state';
const DRAFT_STORAGE_KEY = 'mwf_form_draft';
const DEFAULT_TIMEOUT_MS = 25000;

/**
 * Menghasilkan pengenal unik permintaan berstandar UUID v4.
 *
 * @returns {string}
 */
export function generateClientRequestId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }

  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40; // Versi 4
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // Varian RFC 4122

    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  // Fallback darurat untuk lingkungan WebView lama tanpa Web Crypto API
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const rand = (Math.random() * 16) | 0;
    const val = char === 'x' ? rand : (rand & 0x3) | 0x8;
    return val.toString(16);
  });
}

/**
 * Mengirimkan payload formulir ke endpoint Google Apps Script (/exec),
 * mengelola timeout via AbortController, menyimpan state ke sessionStorage,
 * serta mengalihkan pengguna ke halaman hasil (sukses.html atau gagal.html).
 *
 * @param {Object} params
 * @param {Object} params.config - Objek konfigurasi utama (FORM_CONFIG).
 * @param {Object} params.answers - Peta jawaban kolom formulir.
 * @param {Object|null} [params.attachment=null] - Objek lampiran gambar terkompresi.
 * @param {Function} [params.onSuccess] - Callback opsional sebelum redirect sukses.
 * @returns {Promise<void>}
 */
export async function submitForm({ config, answers, attachment = null, onSuccess } = {}) {
  const endpointUrl = String(config?.api?.endpointUrl || '').trim();
  if (!endpointUrl) {
    throw new Error('URL endpoint API belum dikonfigurasi pada config.js.');
  }

  const timeoutMs =
    typeof config?.api?.timeoutMs === 'number' && config.api.timeoutMs > 0
      ? config.api.timeoutMs
      : DEFAULT_TIMEOUT_MS;

  const clientRequestId = generateClientRequestId();
  const hasAttachment = Boolean(
    attachment &&
      typeof attachment === 'object' &&
      typeof attachment.base64Data === 'string' &&
      attachment.base64Data.length > 0
  );

  // Susun kontrak JSON payload sesuai Section 5.2 dokumen arsitektur
  const payload = {
    meta: {
      formId: String(config?.metadata?.formId || ''),
      clientRequestId,
      submittedAtClient: new Date().toISOString()
    },
    answers: answers && typeof answers === 'object' ? answers : {},
    attachment: hasAttachment
      ? {
          enabled: true,
          fieldKey: attachment.fieldKey || config?.upload?.fieldKey || 'bukti_pembayaran',
          fileName: attachment.fileName || 'lampiran.jpg',
          mimeType: attachment.mimeType || 'image/jpeg',
          base64Data: attachment.base64Data
        }
      : {
          enabled: false
        }
  };

  // Pastikan draf teks tersimpan sementara selama proses transmisi berlangsung
  preserveTextDraft(payload.answers);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    // Gunakan text/plain;charset=utf-8 & redirect: 'follow' agar lolos CORS GAS tanpa preflight OPTIONS
    const response = await fetch(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: controller.signal
    });

    const rawResponseText = await response.text();
    let responseData;

    try {
      responseData = JSON.parse(rawResponseText);
    } catch {
      handleFailureNavigation(
        {
          errorCode: response.ok ? 'INVALID_SERVER_RESPONSE' : `HTTP_${response.status}`,
          userMessage:
            'Server mengembalikan respons yang tidak dapat dibaca. Pastikan deployment Google Apps Script diatur ke akses "Anyone".',
          timestamp: new Date().toISOString()
        },
        payload.answers
      );
      return;
    }

    if (response.ok && responseData && responseData.status === 'success') {
      const txSummary = {
        status: 'success',
        registrationId: String(responseData.registrationId || ''),
        applicantName: extractApplicantName(config, payload.answers),
        submittedAt: String(responseData.timestamp || new Date().toISOString()),
        hasAttachment,
        message: String(responseData.message || ''),
        clientRequestId
      };

      saveSessionJson(TX_STATE_KEY, txSummary);
      removeSessionKey(DRAFT_STORAGE_KEY);

      if (typeof onSuccess === 'function') {
        onSuccess(txSummary);
      }

      window.location.replace('./sukses.html');
      return;
    }

    // Respons validasi/bisnis gagal dari Code.gs (mis. FORM_CLOSED, VALIDATION_FAILED)
    handleFailureNavigation(
      {
        errorCode: String(responseData?.errorCode || `HTTP_${response.status || 400}`),
        userMessage: String(
          responseData?.message ||
            'Pengiriman data ditolak oleh server. Silakan periksa kembali isian Anda.'
        ),
        invalidFields: Array.isArray(responseData?.invalidFields)
          ? responseData.invalidFields
          : [],
        timestamp: String(responseData?.timestamp || new Date().toISOString())
      },
      payload.answers
    );
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';

    handleFailureNavigation(
      {
        errorCode: isTimeout ? 'REQUEST_TIMEOUT' : 'NETWORK_ERROR',
        userMessage: isTimeout
          ? `Waktu koneksi habis setelah ${Math.round(timeoutMs / 1000)} detik. Periksa kestabilan internet Anda dan coba kirim ulang.`
          : 'Gagal terhubung ke server. Periksa koneksi internet Anda lalu coba kirim ulang.',
        timestamp: new Date().toISOString()
      },
      payload.answers
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Menyimpan detail galat ke mwf_tx_state, mempertahankan draf mwf_form_draft,
 * dan mengalihkan pengguna ke halaman gagal.html.
 *
 * @param {Object} errorState
 * @param {Object} answers
 */
function handleFailureNavigation(errorState, answers) {
  saveSessionJson(TX_STATE_KEY, errorState);
  preserveTextDraft(answers);
  window.location.replace('./gagal.html');
}

/**
 * Mengambil nama pendaftar dari kolom bertipe 'text' pertama yang terisi
 * untuk ditampilkan pada ringkasan sukses.html.
 *
 * @param {Object} config
 * @param {Object} answers
 * @returns {string}
 */
function extractApplicantName(config, answers) {
  if (!answers || typeof answers !== 'object') return '';

  const fields = Array.isArray(config?.fields) ? config.fields : [];
  for (const field of fields) {
    if (field?.type === 'text' && typeof answers[field.id] === 'string') {
      const val = answers[field.id].trim();
      if (val) return val;
    }
  }

  for (const value of Object.values(answers)) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }

  return '';
}

/**
 * Memastikan draf jawaban teks tetap tersimpan di sessionStorage saat terjadi kegagalan.
 *
 * @param {Object} answers
 */
function preserveTextDraft(answers) {
  if (!answers || typeof answers !== 'object') return;
  saveSessionJson(DRAFT_STORAGE_KEY, answers);
}

/**
 * Menulis objek JSON ke sessionStorage secara aman.
 *
 * @param {string} key
 * @param {Object} value
 */
function saveSessionJson(key, value) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Abaikan jika penyimpanan sesi dibatasi oleh mode privat peramban
  }
}

/**
 * Menghapus kunci tertentu dari sessionStorage secara aman.
 *
 * @param {string} key
 */
function removeSessionKey(key) {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Abaikan
  }
}
