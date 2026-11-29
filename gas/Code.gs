/**
 * ============================================================================
 * MASTER WEB FORMULIR — BACKEND API (GOOGLE APPS SCRIPT)
 * ============================================================================
 * Target Lingkungan : Akun Google Pribadi Gratis (@gmail.com)
 * Layanan Terhubung : Google Sheets & Google Drive
 * Versi             : v0.1 (2026-11-29)
 *
 * PETUNJUK KONFIGURASI ADMIN:
 * 1. Isi `spreadsheetId` dengan ID Google Sheets tujuan (dari URL Spreadsheet).
 * 2. Isi `sheetName` dengan nama tab/sheet tempat menyimpan data (mis. "Responses").
 * 3. Isi `driveFolderId` dengan ID Folder Google Drive tempat menyimpan bukti unggahan.
 * 4. Pastikan `formId`, `isOpen`, pengaturan `upload`, dan daftar `fields`
 *    SELALU SINKRON dengan berkas `assets/js/config.js` di frontend.
 * 5. Setiap kali mengubah isi file ini, lakukan Deploy Ulang (New Version)
 *    agar perubahan aktif pada URL Web App `/exec`.
 * ============================================================================
 */

const SERVER_SCHEMA = {
  // Sakelar utama status pendaftaran di sisi server (Anti-Manipulasi)
  isOpen: true,

  // Identitas unik formulir (harus sama persis dengan metadata.formId di config.js)
  formId: "event-reg-2026-11",

  // Target penyimpanan Google Sheets & Google Drive
  spreadsheetId: "ISI_DENGAN_ID_GOOGLE_SPREADSHEET_ANDA",
  sheetName: "Responses",
  driveFolderId: "ISI_DENGAN_ID_FOLDER_GOOGLE_DRIVE_ANDA",

  // Zona waktu untuk pencatatan timestamp & penomoran ID registrasi
  timeZone: "Asia/Jakarta",

  // Aturan validasi berkas lampiran (harus selaras dengan objek upload di config.js)
  upload: {
    enabled: true,
    required: true,
    fieldKey: "bukti_pembayaran",
    maxDecodedSizeBytes: 1572864, // Maksimal 1,5 MB (1.5 * 1024 * 1024) pasca-kompresi
    allowedMimeTypes: ["image/jpeg", "image/png", "image/webp"]
  },

  // Definisi daftar kolom resmi (harus selaras dengan array fields di config.js)
  fields: [
    {
      id: "nama_lengkap",
      type: "text",
      label: "Nama Lengkap (Beserta Gelar)",
      required: true,
      validation: {
        minLength: 3,
        maxLength: 100
      }
    },
    {
      id: "nomor_whatsapp",
      type: "number",
      label: "Nomor WhatsApp Aktif",
      required: true,
      validation: {
        minLength: 9,
        maxLength: 15
      }
    },
    {
      id: "alamat_email",
      type: "email",
      label: "Alamat Email",
      required: true,
      validation: {
        maxLength: 120
      }
    },
    {
      id: "kategori_peserta",
      type: "select",
      label: "Kategori Peserta",
      required: true,
      options: ["Mahasiswa", "Umum", "Akademisi / Dosen"]
    },
    {
      id: "sesi_kehadiran",
      type: "radio",
      label: "Mode Kehadiran",
      required: true,
      options: ["Luring (Offline)", "Daring (Zoom)"]
    },
    {
      id: "minat_topik",
      type: "checkbox",
      label: "Topik yang Diminati (Boleh pilih lebih dari satu)",
      required: false,
      options: ["Cloud Architecture", "AI Engineering", "Cybersecurity"]
    },
    {
      id: "catatan_tambahan",
      type: "textarea",
      label: "Catatan / Kebutuhan Khusus",
      required: false,
      validation: {
        maxLength: 500
      }
    }
  ]
};

// Header kolom sistem standar di bagian paling kiri Google Sheets
const SYSTEM_HEADERS = [
  "Timestamp",
  "Registration ID",
  "Client Request ID",
  "Bukti Unggahan (URL)"
];

/**
 * Endpoint GET sederhana untuk pengecekan status/health check Web App.
 */
function doGet(e) {
  return createJsonResponse_({
    status: "ok",
    service: "Master Web Formulir API",
    formId: SERVER_SCHEMA.formId,
    isOpen: SERVER_SCHEMA.isOpen,
    timestamp: new Date().toISOString()
  });
}

/**
 * Endpoint utama POST untuk menerima pengiriman data formulir dan lampiran Base64.
 * Mendukung payload dengan Content-Type: text/plain;charset=utf-8 (CORS Simple Request).
 */
function doPost(e) {
  // --------------------------------------------------------------------------
  // GERBANG 1: Verifikasi Status Buka/Tutup di Sisi Server
  // --------------------------------------------------------------------------
  if (SERVER_SCHEMA.isOpen !== true) {
    return createJsonResponse_({
      status: "error",
      errorCode: "FORM_CLOSED",
      message: "Pendaftaran telah ditutup oleh penyelenggara."
    });
  }

  // --------------------------------------------------------------------------
  // GERBANG 2: Validasi Integritas Struktur JSON Payload & Whitelist Kunci
  // --------------------------------------------------------------------------
  var payload;
  try {
    if (!e || !e.postData || typeof e.postData.contents !== "string" || !e.postData.contents.trim()) {
      throw new Error("Empty request body");
    }
    payload = JSON.parse(e.postData.contents);
  } catch (parseErr) {
    return createJsonResponse_({
      status: "error",
      errorCode: "INVALID_JSON",
      message: "Format data permintaan tidak valid."
    });
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return createJsonResponse_({
      status: "error",
      errorCode: "INVALID_PAYLOAD",
      message: "Struktur payload tidak sesuai."
    });
  }

  var meta = payload.meta || {};
  if (meta.formId !== SERVER_SCHEMA.formId) {
    return createJsonResponse_({
      status: "error",
      errorCode: "FORM_ID_MISMATCH",
      message: "Identitas formulir tidak cocok dengan konfigurasi server."
    });
  }

  var clientRequestId = typeof meta.clientRequestId === "string" ? meta.clientRequestId.trim() : "";
  if (!clientRequestId || clientRequestId.length > 100) {
    return createJsonResponse_({
      status: "error",
      errorCode: "MISSING_REQUEST_ID",
      message: "ID permintaan klien (clientRequestId) tidak valid."
    });
  }

  var answers = payload.answers;
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
    return createJsonResponse_({
      status: "error",
      errorCode: "INVALID_ANSWERS",
      message: "Data jawaban formulir tidak ditemukan."
    });
  }

  // Tolak kunci jawaban asing yang tidak terdaftar di SERVER_SCHEMA.fields
  var allowedFieldIds = {};
  for (var i = 0; i < SERVER_SCHEMA.fields.length; i++) {
    allowedFieldIds[SERVER_SCHEMA.fields[i].id] = true;
  }

  var submittedKeys = Object.keys(answers);
  var unknownKeys = [];
  for (var k = 0; k < submittedKeys.length; k++) {
    if (!allowedFieldIds[submittedKeys[k]]) {
      unknownKeys.push(submittedKeys[k]);
    }
  }

  if (unknownKeys.length > 0) {
    return createJsonResponse_({
      status: "error",
      errorCode: "UNKNOWN_FIELDS",
      message: "Terdapat kolom tidak dikenal dalam pengiriman data.",
      invalidFields: unknownKeys
    });
  }

  // --------------------------------------------------------------------------
  // GERBANG 3: Validasi Ulang Setiap Kolom Jawaban (answers)
  // --------------------------------------------------------------------------
  var validationResult = validateAnswers_(answers, SERVER_SCHEMA.fields);
  if (!validationResult.valid) {
    return createJsonResponse_({
      status: "error",
      errorCode: "VALIDATION_FAILED",
      message: validationResult.message,
      invalidFields: validationResult.invalidFields
    });
  }

  // --------------------------------------------------------------------------
  // GERBANG 4: Validasi Berkas Base64 (attachment) & Magic Bytes Header Biner
  // --------------------------------------------------------------------------
  var attachmentResult = validateAttachment_(payload.attachment, SERVER_SCHEMA.upload);
  if (!attachmentResult.valid) {
    return createJsonResponse_({
      status: "error",
      errorCode: attachmentResult.errorCode || "INVALID_ATTACHMENT",
      message: attachmentResult.message,
      invalidFields: [SERVER_SCHEMA.upload.fieldKey]
    });
  }

  // --------------------------------------------------------------------------
  // GERBANG 5: Pengecekan Cepat Duplikasi clientRequestId (CacheService)
  // --------------------------------------------------------------------------
  var cache = CacheService.getScriptCache();
  var cacheKey = "mwf_req_" + clientRequestId;
  var cachedRegId = cache.get(cacheKey);
  if (cachedRegId) {
    return createJsonResponse_({
      status: "success",
      registrationId: cachedRegId,
      message: "Pendaftaran sudah tercatat sebelumnya (duplikasi dicegah).",
      timestamp: new Date().toISOString()
    });
  }

  // --------------------------------------------------------------------------
  // EKSEKUSI TRANSAKSI ATOMIK (LockService -> Google Drive -> Google Sheets)
  // --------------------------------------------------------------------------
  var lock = LockService.getScriptLock();
  try {
    // Tunggu maksimal 15 detik untuk mencegah tabrakan penulisan bersamaan
    lock.waitLock(15000);
  } catch (lockErr) {
    return createJsonResponse_({
      status: "error",
      errorCode: "SERVER_BUSY",
      message: "Server sedang sibuk memproses pendaftaran lain. Silakan coba beberapa saat lagi."
    });
  }

  try {
    // Cek ulang cache setelah memperoleh lock untuk mencegah race condition
    var postLockCachedRegId = cache.get(cacheKey);
    if (postLockCachedRegId) {
      return createJsonResponse_({
        status: "success",
        registrationId: postLockCachedRegId,
        message: "Pendaftaran sudah tercatat sebelumnya.",
        timestamp: new Date().toISOString()
      });
    }

    var sheet = getTargetSheet_();

    // Pengecekan sekunder langsung pada sheet jika request masuk setelah cache kedaluwarsa
    var existingRegId = findExistingRegistrationByRequestId_(sheet, clientRequestId);
    if (existingRegId) {
      cache.put(cacheKey, existingRegId, 21600); // Simpan 6 jam
      return createJsonResponse_({
        status: "success",
        registrationId: existingRegId,
        message: "Pendaftaran sudah tercatat sebelumnya.",
        timestamp: new Date().toISOString()
      });
    }

    var now = new Date();
    var registrationId = generateRegistrationId_(now);
    var fileUrl = "";

    // 1. Simpan berkas ke Google Drive terlebih dahulu (jika ada lampiran)
    if (attachmentResult.hasFile) {
      var safeFileName = buildSafeFileName_(
        registrationId,
        attachmentResult.fileName,
        attachmentResult.mimeType
      );
      var blob = Utilities.newBlob(
        attachmentResult.decodedBytes,
        attachmentResult.mimeType,
        safeFileName
      );

      var folder = DriveApp.getFolderById(SERVER_SCHEMA.driveFolderId);
      var createdFile = folder.createFile(blob);
      fileUrl = createdFile.getUrl();
    }

    // 2. Pemetaan kolom dinamis & penulisan baris ke Google Sheets
    var formattedTimestamp = Utilities.formatDate(
      now,
      SERVER_SCHEMA.timeZone || "Asia/Jakarta",
      "yyyy-MM-dd HH:mm:ss"
    );

    appendMappedRow_(sheet, {
      timestamp: formattedTimestamp,
      registrationId: registrationId,
      clientRequestId: clientRequestId,
      fileUrl: fileUrl,
      sanitizedAnswers: validationResult.sanitizedAnswers
    });

    // Tandai clientRequestId di cache selama 6 jam (21600 detik)
    cache.put(cacheKey, registrationId, 21600);

    return createJsonResponse_({
      status: "success",
      registrationId: registrationId,
      message: "Pendaftaran berhasil disimpan.",
      timestamp: now.toISOString()
    });
  } catch (err) {
    console.error("Error doPost:", err);
    return createJsonResponse_({
      status: "error",
      errorCode: "INTERNAL_SERVER_ERROR",
      message: "Terjadi kesalahan saat menyimpan data ke server. Silakan coba lagi."
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * Memvalidasi seluruh jawaban terhadap skema SERVER_SCHEMA.fields.
 */
function validateAnswers_(answers, fieldDefs) {
  var invalidFields = [];
  var firstErrorMessage = "";
  var sanitizedAnswers = {};
  var emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var numberRegex = /^[0-9]+([.,][0-9]+)?$/;

  for (var i = 0; i < fieldDefs.length; i++) {
    var field = fieldDefs[i];
    var rawVal = answers[field.id];
    var rules = field.validation || {};
    var isRequired = field.required === true;

    if (field.type === "checkbox") {
      // Checkbox harus berupa array (atau kosong/undefined jika tidak wajib)
      if (rawVal === undefined || rawVal === null || rawVal === "") {
        if (isRequired) {
          invalidFields.push(field.id);
          if (!firstErrorMessage) firstErrorMessage = "Kolom '" + field.label + "' wajib dipilih minimal satu.";
        } else {
          sanitizedAnswers[field.id] = "";
        }
        continue;
      }

      if (!Array.isArray(rawVal)) {
        invalidFields.push(field.id);
        if (!firstErrorMessage) firstErrorMessage = "Format pilihan pada kolom '" + field.label + "' tidak valid.";
        continue;
      }

      if (isRequired && rawVal.length === 0) {
        invalidFields.push(field.id);
        if (!firstErrorMessage) firstErrorMessage = "Kolom '" + field.label + "' wajib dipilih minimal satu.";
        continue;
      }

      var allowedOpts = Array.isArray(field.options) ? field.options : [];
      var cleanSelected = [];
      var hasInvalidOpt = false;

      for (var j = 0; j < rawVal.length; j++) {
        var item = String(rawVal[j]).trim();
        if (allowedOpts.indexOf(item) === -1) {
          hasInvalidOpt = true;
          break;
        }
        if (cleanSelected.indexOf(item) === -1) {
          cleanSelected.push(item);
        }
      }

      if (hasInvalidOpt) {
        invalidFields.push(field.id);
        if (!firstErrorMessage) firstErrorMessage = "Terdapat opsi tidak sah pada kolom '" + field.label + "'.";
        continue;
      }

      sanitizedAnswers[field.id] = cleanSelected.join(", ");
    } else {
      // Tipe input tunggal: text, number, email, select, radio, textarea
      var strVal = (rawVal === undefined || rawVal === null) ? "" : String(rawVal).trim();

      if (strVal === "") {
        if (isRequired) {
          invalidFields.push(field.id);
          if (!firstErrorMessage) firstErrorMessage = "Kolom '" + field.label + "' wajib diisi.";
        } else {
          sanitizedAnswers[field.id] = "";
        }
        continue;
      }

      // Validasi opsi resmi untuk select & radio
      if (field.type === "select" || field.type === "radio") {
        var validOptions = Array.isArray(field.options) ? field.options : [];
        if (validOptions.indexOf(strVal) === -1) {
          invalidFields.push(field.id);
          if (!firstErrorMessage) firstErrorMessage = "Pilihan pada kolom '" + field.label + "' tidak terdaftar.";
          continue;
        }
      }

      // Validasi format email
      if (field.type === "email" && !emailRegex.test(strVal)) {
        invalidFields.push(field.id);
        if (!firstErrorMessage) firstErrorMessage = "Format alamat email pada '" + field.label + "' tidak valid.";
        continue;
      }

      // Validasi format angka (tetap menjaga angka nol di depan seperti nomor WhatsApp)
      if (field.type === "number" && !numberRegex.test(strVal)) {
        invalidFields.push(field.id);
        if (!firstErrorMessage) firstErrorMessage = "Kolom '" + field.label + "' hanya boleh berisi angka.";
        continue;
      }

      // Validasi minLength dan maxLength
      if (typeof rules.minLength === "number" && strVal.length < rules.minLength) {
        invalidFields.push(field.id);
        if (!firstErrorMessage) {
          firstErrorMessage = "Kolom '" + field.label + "' minimal " + rules.minLength + " karakter.";
        }
        continue;
      }

      if (typeof rules.maxLength === "number" && strVal.length > rules.maxLength) {
        invalidFields.push(field.id);
        if (!firstErrorMessage) {
          firstErrorMessage = "Kolom '" + field.label + "' maksimal " + rules.maxLength + " karakter.";
        }
        continue;
      }

      // Cegah formula injection pada Google Sheets jika teks diawali karakter rumus
      sanitizedAnswers[field.id] = preventSheetFormulaInjection_(strVal);
    }
  }

  return {
    valid: invalidFields.length === 0,
    message: firstErrorMessage || "Data valid.",
    invalidFields: invalidFields,
    sanitizedAnswers: sanitizedAnswers
  };
}

/**
 * Memvalidasi lampiran Base64, ukuran pasca-kompresi, dan magic bytes biner.
 */
function validateAttachment_(attachment, uploadCfg) {
  if (!uploadCfg || uploadCfg.enabled !== true) {
    return { valid: true, hasFile: false };
  }

  var hasPayloadData =
    attachment &&
    typeof attachment === "object" &&
    typeof attachment.base64Data === "string" &&
    attachment.base64Data.trim().length > 0;

  if (!hasPayloadData) {
    if (uploadCfg.required === true) {
      return {
        valid: false,
        errorCode: "ATTACHMENT_REQUIRED",
        message: "Berkas lampiran wajib diunggah."
      };
    }
    return { valid: true, hasFile: false };
  }

  var mimeType = typeof attachment.mimeType === "string" ? attachment.mimeType.trim().toLowerCase() : "";
  if (uploadCfg.allowedMimeTypes.indexOf(mimeType) === -1) {
    return {
      valid: false,
      errorCode: "INVALID_MIME_TYPE",
      message: "Format gambar tidak didukung. Hanya JPEG, PNG, atau WebP yang diizinkan."
    };
  }

  // Bersihkan prefiks DataURL jika masih terbawa
  var rawBase64 = attachment.base64Data.trim().replace(/^data:[^;]+;base64,/i, "");

  // Estimasi ukuran byte sebelum dekode penuh
  var estimatedBytes = Math.ceil((rawBase64.length * 3) / 4);
  if (estimatedBytes > uploadCfg.maxDecodedSizeBytes) {
    return {
      valid: false,
      errorCode: "FILE_TOO_LARGE",
      message: "Ukuran gambar melebihi batas maksimal server (1,5 MB)."
    };
  }

  var decodedBytes;
  try {
    decodedBytes = Utilities.base64Decode(rawBase64);
  } catch (decodeErr) {
    return {
      valid: false,
      errorCode: "CORRUPT_BASE64",
      message: "Data gambar rusak atau gagal didekode."
    };
  }

  if (!decodedBytes || decodedBytes.length === 0 || decodedBytes.length > uploadCfg.maxDecodedSizeBytes) {
    return {
      valid: false,
      errorCode: "FILE_SIZE_INVALID",
      message: "Ukuran biner berkas tidak valid atau melebihi 1,5 MB."
    };
  }

  // Verifikasi Magic Bytes Header Biner sesuai mimeType
  if (!verifyImageMagicBytes_(decodedBytes, mimeType)) {
    return {
      valid: false,
      errorCode: "MAGIC_BYTES_MISMATCH",
      message: "Isi berkas gambar tidak cocok dengan tipe file yang diklaim."
    };
  }

  return {
    valid: true,
    hasFile: true,
    mimeType: mimeType,
    fileName: typeof attachment.fileName === "string" ? attachment.fileName : "lampiran",
    decodedBytes: decodedBytes
  };
}

/**
 * Memeriksa signature biner (magic bytes) JPEG, PNG, dan WebP.
 * Catatan: Utilities.base64Decode() di GAS mengembalikan signed byte (-128..127),
 * sehingga perlu operasi `& 0xFF` untuk konversi ke unsigned byte (0..255).
 */
function verifyImageMagicBytes_(bytes, mimeType) {
  if (bytes.length < 12) return false;

  var b0 = bytes[0] & 0xFF;
  var b1 = bytes[1] & 0xFF;
  var b2 = bytes[2] & 0xFF;
  var b3 = bytes[3] & 0xFF;

  if (mimeType === "image/jpeg") {
    // JPEG magic bytes: FF D8 FF
    return b0 === 0xFF && b1 === 0xD8 && b2 === 0xFF;
  }

  if (mimeType === "image/png") {
    // PNG magic bytes: 89 50 4E 47
    return b0 === 0x89 && b1 === 0x50 && b2 === 0x4E && b3 === 0x47;
  }

  if (mimeType === "image/webp") {
    // WebP magic bytes: 52 49 46 46 ("RIFF") + "WEBP" pada byte ke-8..11
    var isRiff = b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46;
    var isWebp =
      (bytes[8] & 0xFF) === 0x57 &&
      (bytes[9] & 0xFF) === 0x45 &&
      (bytes[10] & 0xFF) === 0x42 &&
      (bytes[11] & 0xFF) === 0x50;
    return isRiff && isWebp;
  }

  return false;
}

/**
 * Mengambil sheet target (membuat tab baru jika belum ada).
 */
function getTargetSheet_() {
  var ss = SpreadsheetApp.openById(SERVER_SCHEMA.spreadsheetId);
  var sheet = ss.getSheetByName(SERVER_SCHEMA.sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(SERVER_SCHEMA.sheetName);
  }
  return sheet;
}

/**
 * Memetakan kolom dinamis berdasarkan Row 1 pada Google Sheets dan menulis baris baru.
 */
function appendMappedRow_(sheet, record) {
  var lastCol = sheet.getLastColumn();
  var headers = [];

  if (lastCol === 0) {
    // Inisialisasi header awal jika sheet masih kosong melompong
    headers = SYSTEM_HEADERS.slice();
    for (var i = 0; i < SERVER_SCHEMA.fields.length; i++) {
      headers.push(SERVER_SCHEMA.fields[i].label);
    }
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  } else {
    headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
      return String(h).trim();
    });

    // Pastikan kolom sistem ada di Row 1
    var addedHeaders = [];
    for (var s = 0; s < SYSTEM_HEADERS.length; s++) {
      if (headers.indexOf(SYSTEM_HEADERS[s]) === -1) {
        headers.push(SYSTEM_HEADERS[s]);
        addedHeaders.push(SYSTEM_HEADERS[s]);
      }
    }

    // Tambahkan label kolom baru dari SERVER_SCHEMA.fields ke ujung kanan Row 1 jika belum ada
    for (var f = 0; f < SERVER_SCHEMA.fields.length; f++) {
      var fieldLabel = SERVER_SCHEMA.fields[f].label;
      if (headers.indexOf(fieldLabel) === -1) {
        headers.push(fieldLabel);
        addedHeaders.push(fieldLabel);
      }
    }

    if (addedHeaders.length > 0) {
      sheet
        .getRange(1, lastCol + 1, 1, addedHeaders.length)
        .setValues([addedHeaders]);
    }
  }

  // Susun array nilai baris sesuai urutan indeks header pada Row 1
  var rowValues = new Array(headers.length);
  for (var c = 0; c < headers.length; c++) {
    rowValues[c] = "";
  }

  setCellByHeader_(headers, rowValues, "Timestamp", record.timestamp);
  setCellByHeader_(headers, rowValues, "Registration ID", record.registrationId);
  setCellByHeader_(headers, rowValues, "Client Request ID", record.clientRequestId);
  setCellByHeader_(headers, rowValues, "Bukti Unggahan (URL)", record.fileUrl);

  for (var idx = 0; idx < SERVER_SCHEMA.fields.length; idx++) {
    var fieldDef = SERVER_SCHEMA.fields[idx];
    var val = record.sanitizedAnswers[fieldDef.id];
    setCellByHeader_(headers, rowValues, fieldDef.label, val !== undefined ? val : "");
  }

  sheet.appendRow(rowValues);
}

/**
 * Helper mengisi nilai sel berdasarkan kecocokan nama header.
 */
function setCellByHeader_(headers, rowValues, headerName, value) {
  var colIndex = headers.indexOf(headerName);
  if (colIndex !== -1) {
    rowValues[colIndex] = value;
  }
}

/**
 * Mengecek apakah clientRequestId sudah tercatat di 200 baris terakhir sheet.
 */
function findExistingRegistrationByRequestId_(sheet, clientRequestId) {
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow <= 1 || lastCol === 0) return null;

  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var reqIdColIdx = headers.indexOf("Client Request ID");
  var regIdColIdx = headers.indexOf("Registration ID");
  if (reqIdColIdx === -1 || regIdColIdx === -1) return null;

  var checkCount = Math.min(lastRow - 1, 200);
  var startRow = lastRow - checkCount + 1;
  var data = sheet.getRange(startRow, 1, checkCount, lastCol).getValues();

  for (var r = data.length - 1; r >= 0; r--) {
    if (String(data[r][reqIdColIdx]).trim() === clientRequestId) {
      return String(data[r][regIdColIdx]).trim();
    }
  }
  return null;
}

/**
 * Membuat ID Registrasi unik berformat REG-YYYYMMDD-XXXX.
 */
function generateRegistrationId_(dateObj) {
  var datePart = Utilities.formatDate(
    dateObj,
    SERVER_SCHEMA.timeZone || "Asia/Jakarta",
    "yyyyMMdd"
  );
  var chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  var randomPart = "";
  for (var i = 0; i < 4; i++) {
    randomPart += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return "REG-" + datePart + "-" + randomPart;
}

/**
 * Membersihkan nama berkas dan memastikan ekstensi sesuai mimeType.
 */
function buildSafeFileName_(registrationId, originalName, mimeType) {
  var extMap = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp"
  };
  var ext = extMap[mimeType] || ".jpg";
  var baseName = String(originalName || "bukti")
    .replace(/\.[^/.]+$/, "")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .substring(0, 40);

  if (!baseName) baseName = "bukti";
  return registrationId + "_" + baseName + ext;
}

/**
 * Mencegah formula injection (CSV/Spreadsheet injection) pada teks input pengguna.
 */
function preventSheetFormulaInjection_(str) {
  if (/^[=+\-@]/.test(str)) {
    return "'" + str;
  }
  return str;
}

/**
 * Membungkus respons JSON standar Google Apps Script.
 */
function createJsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
