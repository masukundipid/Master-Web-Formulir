/**
 * ============================================================================
 * MODUL VALIDASI & KOMPRESI GAMBAR HEMAT MEMORI (ANTI-CRASH WEBVIEW)
 * ============================================================================
 * Acuan Teknis : 02_ARCH_MasterWebFormulir_v0.1_20261129.md (Section 4)
 * Dependensi   : Nol (ES6+ Modules & HTML5 Canvas API murni)
 * ============================================================================
 */

const DEFAULT_ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const DEFAULT_MAX_RAW_SIZE_BYTES = 5242880; // 5 MB (5 * 1024 * 1024)
const DEFAULT_MAX_DIMENSION_PX = 1280;
const DEFAULT_QUALITY = 0.75;
const DEFAULT_OUTPUT_MIME_TYPE = 'image/jpeg';

/**
 * Validasi gerbang awal (pre-decode gate) sebelum berkas dimuat ke memori.
 *
 * @param {File} file - Objek File dari input pengguna.
 * @param {Object} [uploadConfig={}] - Konfigurasi unggah dari FORM_CONFIG.upload.
 * @throws {Error} Jika berkas kosong, tipe MIME tidak diizinkan, atau ukuran > 5 MB.
 */
export function validateImageFile(file, uploadConfig = {}) {
  if (!file || typeof file !== 'object' || typeof file.size !== 'number') {
    throw new Error('Berkas gambar tidak valid atau gagal dibaca.');
  }

  const allowedTypes =
    Array.isArray(uploadConfig.allowedMimeTypes) && uploadConfig.allowedMimeTypes.length > 0
      ? uploadConfig.allowedMimeTypes
      : DEFAULT_ALLOWED_MIME_TYPES;

  const maxBytes =
    typeof uploadConfig.maxRawSizeBytes === 'number' && uploadConfig.maxRawSizeBytes > 0
      ? uploadConfig.maxRawSizeBytes
      : DEFAULT_MAX_RAW_SIZE_BYTES;

  const normalizedMime = String(file.type || '').toLowerCase();
  if (!allowedTypes.includes(normalizedMime)) {
    throw new Error(
      'Format berkas tidak didukung. Harap unggah gambar berformat JPG, PNG, atau WebP.'
    );
  }

  if (file.size <= 0) {
    throw new Error('Berkas gambar kosong atau rusak. Silakan pilih berkas lain.');
  }

  if (file.size > maxBytes) {
    const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    throw new Error(
      `Ukuran gambar melebihi batas maksimal ${maxMb} MB. Silakan pilih berkas yang lebih kecil.`
    );
  }
}

/**
 * Mengompresi berkas gambar secara hemat memori menggunakan ObjectURL & Offscreen Canvas,
 * lalu mengekspor hasil ke JPEG tanpa prefiks DataURL pada properti `base64Data`.
 *
 * @param {File} file - Objek File mentah hasil pemilihan pengguna.
 * @param {Object} [uploadConfig={}] - Konfigurasi unggah & kompresi dari FORM_CONFIG.upload.
 * @returns {Promise<{
 *   base64Data: string,
 *   mimeType: string,
 *   fileName: string,
 *   originalSize: number,
 *   compressedSize: number,
 *   sizeBytes: number,
 *   previewDataUrl: string
 * }>}
 */
export async function compressImage(file, uploadConfig = {}) {
  // 1. Validasi Awal Instan
  validateImageFile(file, uploadConfig);

  const compressionCfg = uploadConfig.compression || {};
  const maxDimensionPx =
    typeof compressionCfg.maxDimensionPx === 'number' && compressionCfg.maxDimensionPx > 0
      ? compressionCfg.maxDimensionPx
      : DEFAULT_MAX_DIMENSION_PX;
  const quality =
    typeof compressionCfg.quality === 'number' &&
    compressionCfg.quality > 0 &&
    compressionCfg.quality <= 1
      ? compressionCfg.quality
      : DEFAULT_QUALITY;
  const outputMimeType = compressionCfg.outputMimeType || DEFAULT_OUTPUT_MIME_TYPE;

  let objectUrl = null;
  let img = null;
  let canvas = null;
  let ctx = null;

  try {
    // 2. Dekode Tanpa Lonjakan Memori (Zero-Copy Blob Pointer)
    objectUrl = URL.createObjectURL(file);
    img = await loadImageAsync(objectUrl);

    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;

    if (!naturalWidth || !naturalHeight) {
      throw new Error('Dimensi gambar tidak dapat dibaca. Pastikan berkas gambar tidak rusak.');
    }

    // 3. Kalkulasi Skala Dimensi Proporsional
    const longestSide = Math.max(naturalWidth, naturalHeight);
    let targetWidth = naturalWidth;
    let targetHeight = naturalHeight;

    if (longestSide > maxDimensionPx) {
      const scale = maxDimensionPx / longestSide;
      targetWidth = Math.max(1, Math.round(naturalWidth * scale));
      targetHeight = Math.max(1, Math.round(naturalHeight * scale));
    }

    // 4. Render ke Offscreen Canvas & Encode ke JPEG
    canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    ctx = canvas.getContext('2d', { alpha: false }) || canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Peramban gagal menginisialisasi kanvas pemrosesan gambar.');
    }

    // Isi latar putih agar area transparan pada PNG/WebP tidak berubah hitam saat dikonversi ke JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    // Lepaskan pointer blob mentah segera setelah bitmap digambar ke kanvas
    URL.revokeObjectURL(objectUrl);
    objectUrl = null;

    const previewDataUrl = canvas.toDataURL(outputMimeType, quality);
    const commaIdx = previewDataUrl.indexOf(',');
    if (commaIdx === -1) {
      throw new Error('Gagal mengonversi hasil kompresi gambar ke format Base64.');
    }

    const base64Data = previewDataUrl.slice(commaIdx + 1);
    const compressedSize = calculateBase64ByteLength(base64Data);
    const normalizedFileName = buildCompressedFileName(file.name, outputMimeType);

    return {
      base64Data,
      mimeType: outputMimeType,
      fileName: normalizedFileName,
      originalSize: file.size,
      compressedSize,
      sizeBytes: compressedSize,
      previewDataUrl
    };
  } finally {
    // 5. Pembersihan Memori Agresif (Wajib untuk mencegah OOM crash di WebView seluler)
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
    if (img) {
      img.onload = null;
      img.onerror = null;
      img.src = '';
      img = null;
    }
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
    }
    ctx = null;
  }
}

/**
 * Memuat HTMLImageElement secara asinkron tanpa memblokir thread utama UI.
 *
 * @param {string} srcUrl - Blob ObjectURL gambar.
 * @returns {Promise<HTMLImageElement>}
 */
function loadImageAsync(srcUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';

    image.onload = () => resolve(image);
    image.onerror = () => {
      reject(new Error('Gagal memuat berkas gambar. Pastikan berkas tidak korup.'));
    };

    image.src = srcUrl;
  });
}

/**
 * Menghitung ukuran biner aktual (dalam byte) dari string Base64 murni.
 *
 * @param {string} base64Str - String Base64 tanpa prefiks DataURL.
 * @returns {number}
 */
function calculateBase64ByteLength(base64Str) {
  if (!base64Str) return 0;
  let padding = 0;
  if (base64Str.endsWith('==')) {
    padding = 2;
  } else if (base64Str.endsWith('=')) {
    padding = 1;
  }
  return Math.max(0, Math.floor((base64Str.length * 3) / 4) - padding);
}

/**
 * Menyesuaikan ekstensi nama berkas agar selaras dengan MIME keluaran hasil kompresi.
 *
 * @param {string} originalName - Nama berkas asli.
 * @param {string} outputMimeType - Tipe MIME hasil kompresi.
 * @returns {string}
 */
function buildCompressedFileName(originalName, outputMimeType) {
  const extMap = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp'
  };
  const targetExt = extMap[outputMimeType] || '.jpg';
  const cleanBase = String(originalName || 'lampiran')
    .replace(/\.[^/.]+$/, '')
    .trim();
  return `${cleanBase || 'lampiran'}${targetExt}`;
}
