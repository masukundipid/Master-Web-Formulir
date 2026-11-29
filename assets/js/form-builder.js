import { FORM_CONFIG } from './config.js';
import { compressImage } from './image-compressor.js';
import { submitForm } from './api-client.js';

// ============================================================================
// 1. EKSEKUSI PRA-RENDER: PENGECEKAN STATUS BUKA / TUTUP FORMULIR
// ============================================================================
if (!FORM_CONFIG || FORM_CONFIG.status?.isOpen === false) {
  window.location.replace('./tutup.html');
}

const DRAFT_STORAGE_KEY = 'mwf_form_draft';
const SUPPORTED_FIELD_TYPES = new Set([
  'text',
  'number',
  'email',
  'select',
  'radio',
  'checkbox',
  'textarea'
]);

/** State lampiran gambar hasil kompresi yang siap dikirim */
let processedAttachment = null;
/** Status penguncian pengiriman agar tidak terjadi double-submit */
let isSubmitting = false;

// ============================================================================
// 2. DETEKSI IN-APP BROWSER (WEBVIEW MEDIA SOSIAL & PESAN INSTAN)
// ============================================================================
function detectInAppBrowser(userAgent = navigator.userAgent || '') {
  const detectors = [
    { name: 'WhatsApp', pattern: /WhatsApp/i },
    { name: 'Instagram', pattern: /Instagram/i },
    { name: 'TikTok', pattern: /BytedanceWebview|TikTok|musical_ly/i },
    { name: 'Telegram', pattern: /Telegram/i },
    { name: 'Facebook', pattern: /FBAN|FBAV|FB_IAB/i }
  ];

  for (const item of detectors) {
    if (item.pattern.test(userAgent)) {
      return item.name;
    }
  }
  return null;
}

function setupInAppBrowserBanner() {
  const appName = detectInAppBrowser();
  if (!appName) return;

  const bannerEl = document.getElementById('inapp-banner');
  const titleEl = document.getElementById('inapp-banner-title');
  const textEl = document.getElementById('inapp-banner-text');
  const copyBtn = document.getElementById('btn-copy-link');
  const dismissBtn = document.getElementById('btn-dismiss-banner');

  if (!bannerEl) return;

  const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  const recommendedBrowser = isIOS ? 'Safari' : 'Chrome';

  titleEl.textContent = `Dibuka dari Browser ${appName}`;
  textEl.textContent = `Untuk kelancaran pengisian dan unggah foto bukti, buka tautan ini di peramban ${recommendedBrowser} melalui menu titik tiga (⋮) atau ikon bagikan.`;
  bannerEl.hidden = false;

  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(window.location.href);
        copyBtn.textContent = 'Tautan Disalin!';
        setTimeout(() => {
          copyBtn.textContent = 'Salin Tautan';
        }, 2500);
      } catch {
        copyBtn.textContent = 'Salin Manual di URL';
      }
    });
  }

  if (dismissBtn) {
    dismissBtn.addEventListener('click', () => {
      bannerEl.hidden = true;
    });
  }
}

// ============================================================================
// 3. VALIDASI KEAMANAN PATH ASET QRIS LOKAL
// ============================================================================
function isValidLocalQrisPath(path) {
  if (typeof path !== 'string') return false;
  const trimmed = path.trim();
  // Wajib diawali ./assets/img/ dan bebas dari traversal direktori atau protokol eksternal
  if (!trimmed.startsWith('./assets/img/')) return false;
  if (trimmed.includes('..') || /^(https?:|\/\/|data:|javascript:)/i.test(trimmed)) {
    return false;
  }
  return /\.(png|jpe?g|webp)$/i.test(trimmed);
}

function renderPaymentSection() {
  const paymentCfg = FORM_CONFIG.payment;
  const sectionEl = document.getElementById('payment-section');
  if (!sectionEl || !paymentCfg || paymentCfg.enabled !== true) return;

  const amountEl = document.getElementById('payment-amount');
  const merchantEl = document.getElementById('payment-merchant');
  const qrisWrapperEl = document.getElementById('qris-image-wrapper');
  const instructionsEl = document.getElementById('payment-instructions');

  amountEl.textContent = paymentCfg.formattedAmount || '';
  merchantEl.textContent = paymentCfg.merchantName || '';
  instructionsEl.textContent = paymentCfg.instructions || '';

  if (isValidLocalQrisPath(paymentCfg.qrisImagePath)) {
    const img = document.createElement('img');
    img.src = paymentCfg.qrisImagePath;
    img.alt = `Kode QRIS Pembayaran ${paymentCfg.merchantName || ''}`.trim();
    img.className = 'payment-box__qris-img';
    img.loading = 'lazy';
    img.addEventListener('error', () => {
      qrisWrapperEl.replaceChildren();
      const errNote = document.createElement('p');
      errNote.className = 'payment-box__qris-error';
      errNote.textContent = 'Gambar QRIS lokal tidak ditemukan pada direktori aset.';
      qrisWrapperEl.appendChild(errNote);
    });
    qrisWrapperEl.appendChild(img);
  } else {
    console.error('Konfigurasi QRIS ditolak: qrisImagePath harus berupa path lokal di ./assets/img/');
    const errNote = document.createElement('p');
    errNote.className = 'payment-box__qris-error';
    errNote.textContent = 'Konfigurasi path gambar QRIS tidak valid. Hubungi penyelenggara.';
    qrisWrapperEl.appendChild(errNote);
  }

  sectionEl.hidden = false;
}

// ============================================================================
// 4. PEMULIHAN DRAF FORMULIR DARI SESSION STORAGE
// ============================================================================
function loadFormDraft() {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function saveFormDraft(answers) {
  try {
    window.sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(answers));
  } catch {
    // Abaikan jika kuota storage penuh
  }
}

export function clearFormDraft() {
  try {
    window.sessionStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Abaikan
  }
}

// ============================================================================
// 5. PEMBENTUKAN ELEMEN DOM DINAMIS (AMAN DARI XSS - TANPA innerHTML)
// ============================================================================
function renderDynamicFields(draftData) {
  const container = document.getElementById('dynamic-fields-container');
  if (!container) return;

  const fields = Array.isArray(FORM_CONFIG.fields) ? FORM_CONFIG.fields : [];

  for (const field of fields) {
    if (!field || !field.id || !SUPPORTED_FIELD_TYPES.has(field.type)) {
      continue;
    }

    const groupEl = document.createElement('div');
    groupEl.className = 'form-group';
    groupEl.dataset.fieldId = field.id;

    const isChoiceGroup = field.type === 'radio' || field.type === 'checkbox';
    const labelEl = document.createElement(isChoiceGroup ? 'span' : 'label');
    labelEl.className = 'form-label';
    if (!isChoiceGroup) {
      labelEl.htmlFor = `field-${field.id}`;
    } else {
      labelEl.id = `label-${field.id}`;
    }
    labelEl.textContent = field.label || field.id;

    if (field.required === true) {
      const reqSpan = document.createElement('span');
      reqSpan.className = 'required-mark';
      reqSpan.setAttribute('aria-hidden', 'true');
      reqSpan.textContent = '*';
      labelEl.appendChild(reqSpan);
    }

    groupEl.appendChild(labelEl);

    const draftVal = draftData ? draftData[field.id] : undefined;
    const controlEl = buildFieldControl(field, draftVal);
    groupEl.appendChild(controlEl);

    const errorEl = document.createElement('p');
    errorEl.id = `error-${field.id}`;
    errorEl.className = 'field-error';
    errorEl.setAttribute('role', 'alert');
    errorEl.hidden = true;
    groupEl.appendChild(errorEl);

    container.appendChild(groupEl);
  }
}

function buildFieldControl(field, draftVal) {
  const rules = field.validation || {};

  if (field.type === 'text' || field.type === 'email' || field.type === 'number') {
    const input = document.createElement('input');
    input.id = `field-${field.id}`;
    input.name = field.id;
    input.className = 'form-control';
    input.type = field.type;
    if (field.type === 'number') {
      input.inputMode = 'numeric';
    }
    if (field.placeholder) input.placeholder = field.placeholder;
    if (field.required) input.required = true;
    if (typeof rules.minLength === 'number') input.minLength = rules.minLength;
    if (typeof rules.maxLength === 'number') input.maxLength = rules.maxLength;
    if (typeof draftVal === 'string') input.value = draftVal;

    input.addEventListener('input', () => clearFieldError(field.id));
    return input;
  }

  if (field.type === 'textarea') {
    const textarea = document.createElement('textarea');
    textarea.id = `field-${field.id}`;
    textarea.name = field.id;
    textarea.className = 'form-control';
    if (field.placeholder) textarea.placeholder = field.placeholder;
    if (field.required) textarea.required = true;
    if (typeof rules.minLength === 'number') textarea.minLength = rules.minLength;
    if (typeof rules.maxLength === 'number') textarea.maxLength = rules.maxLength;
    if (typeof draftVal === 'string') textarea.value = draftVal;

    textarea.addEventListener('input', () => clearFieldError(field.id));
    return textarea;
  }

  if (field.type === 'select') {
    const select = document.createElement('select');
    select.id = `field-${field.id}`;
    select.name = field.id;
    select.className = 'form-control';
    if (field.required) select.required = true;

    const placeholderOpt = document.createElement('option');
    placeholderOpt.value = '';
    placeholderOpt.textContent = field.placeholder || '-- Pilih Salah Satu --';
    select.appendChild(placeholderOpt);

    const options = Array.isArray(field.options) ? field.options : [];
    for (const optText of options) {
      const opt = document.createElement('option');
      opt.value = String(optText);
      opt.textContent = String(optText);
      if (draftVal === String(optText)) {
        opt.selected = true;
      }
      select.appendChild(opt);
    }

    select.addEventListener('change', () => clearFieldError(field.id));
    return select;
  }

  // Tipe 'radio' atau 'checkbox'
  const listWrapper = document.createElement('div');
  listWrapper.className = 'choice-list';
  listWrapper.setAttribute('role', field.type === 'radio' ? 'radiogroup' : 'group');
  listWrapper.setAttribute('aria-labelledby', `label-${field.id}`);

  const options = Array.isArray(field.options) ? field.options : [];
  options.forEach((optText, idx) => {
    const strOpt = String(optText);
    const itemLabel = document.createElement('label');
    itemLabel.className = 'choice-item';

    const input = document.createElement('input');
    input.type = field.type;
    input.id = `field-${field.id}-${idx}`;
    input.name = field.id;
    input.value = strOpt;

    if (field.type === 'radio' && draftVal === strOpt) {
      input.checked = true;
    } else if (field.type === 'checkbox' && Array.isArray(draftVal) && draftVal.includes(strOpt)) {
      input.checked = true;
    }

    input.addEventListener('change', () => clearFieldError(field.id));

    const spanText = document.createElement('span');
    spanText.className = 'choice-item__text';
    spanText.textContent = strOpt;

    itemLabel.appendChild(input);
    itemLabel.appendChild(spanText);
    listWrapper.appendChild(itemLabel);
  });

  return listWrapper;
}

// ============================================================================
// 6. PENGELOLAAN UNGGAH GAMBAR & HOOK KE image-compressor.js
// ============================================================================
function setupUploadSection() {
  const uploadCfg = FORM_CONFIG.upload;
  const sectionEl = document.getElementById('upload-section');
  if (!sectionEl || !uploadCfg || uploadCfg.enabled !== true) return;

  const labelTextEl = document.getElementById('upload-label-text');
  const reqMarkEl = document.getElementById('upload-required-mark');
  const helperEl = document.getElementById('upload-helper-text');
  const fileInput = document.getElementById('file-input');
  const removeBtn = document.getElementById('btn-remove-file');

  labelTextEl.textContent = uploadCfg.label || 'Unggah Gambar';
  helperEl.textContent = uploadCfg.helperText || 'Format JPG, PNG, atau WebP. Maksimal 5 MB.';
  reqMarkEl.hidden = uploadCfg.required !== true;

  if (Array.isArray(uploadCfg.allowedMimeTypes) && uploadCfg.allowedMimeTypes.length > 0) {
    fileInput.accept = uploadCfg.allowedMimeTypes.join(',');
  }

  fileInput.addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    await handleFileSelection(file);
  });

  removeBtn.addEventListener('click', () => {
    resetAttachmentState();
  });

  sectionEl.hidden = false;
}

async function handleFileSelection(file) {
  const statusEl = document.getElementById('upload-status');
  const previewContainer = document.getElementById('upload-preview-container');
  const previewImg = document.getElementById('upload-preview-img');
  const fileInfoEl = document.getElementById('upload-file-info');
  const submitBtn = document.getElementById('btn-submit');

  clearUploadError();
  processedAttachment = null;
  previewContainer.hidden = true;
  previewImg.removeAttribute('src');

  statusEl.textContent = 'Memvalidasi dan mengompresi gambar...';
  statusEl.hidden = false;
  submitBtn.disabled = true;

  try {
    // Delegasi kompresi hemat memori ke modul image-compressor.js
    const result = await compressImage(file, FORM_CONFIG.upload);

    processedAttachment = {
      enabled: true,
      fieldKey: FORM_CONFIG.upload.fieldKey || 'bukti_pembayaran',
      fileName: result.fileName || file.name,
      mimeType: result.mimeType || 'image/jpeg',
      base64Data: result.base64Data
    };

    // Tampilkan pratinjau dari hasil Base64 terkompresi (ringan, ~80-250 KB)
    previewImg.src = `data:${processedAttachment.mimeType};base64,${processedAttachment.base64Data}`;
    const sizeKb = Math.max(1, Math.round((result.sizeBytes || 0) / 1024));
    fileInfoEl.textContent = `${processedAttachment.fileName} (${sizeKb} KB siap kirim)`;

    statusEl.hidden = true;
    previewContainer.hidden = false;
  } catch (err) {
    processedAttachment = null;
    const fileInput = document.getElementById('file-input');
    if (fileInput) fileInput.value = '';
    statusEl.hidden = true;
    showUploadError(err?.message || 'Berkas gambar tidak valid atau gagal diproses.');
  } finally {
    if (!isSubmitting) {
      submitBtn.disabled = false;
    }
  }
}

function resetAttachmentState() {
  processedAttachment = null;
  const fileInput = document.getElementById('file-input');
  const statusEl = document.getElementById('upload-status');
  const previewContainer = document.getElementById('upload-preview-container');
  const previewImg = document.getElementById('upload-preview-img');

  if (fileInput) fileInput.value = '';
  if (statusEl) statusEl.hidden = true;
  if (previewContainer) previewContainer.hidden = true;
  if (previewImg) previewImg.removeAttribute('src');
  clearUploadError();
}

// ============================================================================
// 7. PENGUMPULAN NILAI & VALIDASI SISI KLIEN
// ============================================================================
function collectAnswers() {
  const answers = {};
  const fields = Array.isArray(FORM_CONFIG.fields) ? FORM_CONFIG.fields : [];

  for (const field of fields) {
    if (!field || !field.id || !SUPPORTED_FIELD_TYPES.has(field.type)) continue;

    if (field.type === 'radio') {
      const checked = document.querySelector(`input[name="${CSS.escape(field.id)}"]:checked`);
      answers[field.id] = checked ? checked.value : '';
    } else if (field.type === 'checkbox') {
      const checkedNodes = document.querySelectorAll(`input[name="${CSS.escape(field.id)}"]:checked`);
      answers[field.id] = Array.from(checkedNodes).map((el) => el.value);
    } else {
      const el = document.getElementById(`field-${field.id}`);
      answers[field.id] = el ? el.value.trim() : '';
    }
  }

  return answers;
}

function validateAllInputs(answers) {
  let isValid = true;
  let firstInvalidElement = null;
  const fields = Array.isArray(FORM_CONFIG.fields) ? FORM_CONFIG.fields : [];
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const numberRegex = /^[0-9]+([.,][0-9]+)?$/;

  for (const field of fields) {
    if (!field || !field.id || !SUPPORTED_FIELD_TYPES.has(field.type)) continue;
    clearFieldError(field.id);

    const val = answers[field.id];
    const rules = field.validation || {};
    const required = field.required === true;

    if (field.type === 'checkbox') {
      if (required && (!Array.isArray(val) || val.length === 0)) {
        setFieldError(field.id, `Pilih minimal satu opsi pada "${field.label}".`);
        isValid = false;
        firstInvalidElement ||= document.querySelector(`[data-field-id="${CSS.escape(field.id)}"]`);
      }
      continue;
    }

    const strVal = typeof val === 'string' ? val : '';

    if (strVal === '') {
      if (required) {
        setFieldError(field.id, `Kolom "${field.label}" wajib diisi.`);
        isValid = false;
        firstInvalidElement ||= document.getElementById(`field-${field.id}`) ||
          document.querySelector(`[data-field-id="${CSS.escape(field.id)}"]`);
      }
      continue;
    }

    if (field.type === 'email' && !emailRegex.test(strVal)) {
      setFieldError(field.id, 'Masukkan format alamat email yang valid.');
      isValid = false;
      firstInvalidElement ||= document.getElementById(`field-${field.id}`);
      continue;
    }

    if (field.type === 'number' && !numberRegex.test(strVal)) {
      setFieldError(field.id, 'Kolom ini hanya boleh berisi angka.');
      isValid = false;
      firstInvalidElement ||= document.getElementById(`field-${field.id}`);
      continue;
    }

    if (typeof rules.minLength === 'number' && strVal.length < rules.minLength) {
      setFieldError(field.id, `Minimal ${rules.minLength} karakter.`);
      isValid = false;
      firstInvalidElement ||= document.getElementById(`field-${field.id}`);
      continue;
    }

    if (typeof rules.maxLength === 'number' && strVal.length > rules.maxLength) {
      setFieldError(field.id, `Maksimal ${rules.maxLength} karakter.`);
      isValid = false;
      firstInvalidElement ||= document.getElementById(`field-${field.id}`);
    }
  }

  // Validasi lampiran unggah jika aktif & wajib
  const uploadCfg = FORM_CONFIG.upload;
  if (uploadCfg?.enabled === true && uploadCfg.required === true && !processedAttachment) {
    showUploadError(`Silakan unggah berkas "${uploadCfg.label || 'lampiran'}" terlebih dahulu.`);
    isValid = false;
    firstInvalidElement ||= document.getElementById('file-input');
  }

  return { isValid, firstInvalidElement };
}

function setFieldError(fieldId, message) {
  const groupEl = document.querySelector(`[data-field-id="${CSS.escape(fieldId)}"]`);
  const errorEl = document.getElementById(`error-${fieldId}`);
  if (groupEl) groupEl.classList.add('form-group--error');
  if (errorEl) {
    errorEl.textContent = message;
    errorEl.hidden = false;
  }
}

function clearFieldError(fieldId) {
  const groupEl = document.querySelector(`[data-field-id="${CSS.escape(fieldId)}"]`);
  const errorEl = document.getElementById(`error-${fieldId}`);
  if (groupEl) groupEl.classList.remove('form-group--error');
  if (errorEl) {
    errorEl.textContent = '';
    errorEl.hidden = true;
  }
}

function showUploadError(message) {
  const dropzone = document.getElementById('upload-dropzone');
  const errorEl = document.getElementById('upload-error');
  if (dropzone) dropzone.classList.add('upload-dropzone--error');
  if (errorEl) {
    errorEl.textContent = message;
    errorEl.hidden = false;
  }
}

function clearUploadError() {
  const dropzone = document.getElementById('upload-dropzone');
  const errorEl = document.getElementById('upload-error');
  if (dropzone) dropzone.classList.remove('upload-dropzone--error');
  if (errorEl) {
    errorEl.textContent = '';
    errorEl.hidden = true;
  }
}

function setSubmitLoadingState(loading) {
  isSubmitting = loading;
  const submitBtn = document.getElementById('btn-submit');
  const spinnerEl = document.getElementById('btn-submit-spinner');
  const btnTextEl = document.getElementById('btn-submit-text');

  if (submitBtn) submitBtn.disabled = loading;
  if (spinnerEl) spinnerEl.hidden = !loading;
  if (btnTextEl) {
    btnTextEl.textContent = loading ? 'Mengirim Data...' : 'Kirim Pendaftaran';
  }
}

// ============================================================================
// 8. INISIALISASI HALAMAN & SIKLUS PENGIRIMAN KE api-client.js
// ============================================================================
function initFormPage() {
  if (FORM_CONFIG.status?.isOpen === false) return;

  const meta = FORM_CONFIG.metadata || {};
  document.title = meta.title || 'Formulir Pendaftaran';

  const organizerEl = document.getElementById('form-organizer');
  const titleEl = document.getElementById('form-title');
  const subtitleEl = document.getElementById('form-subtitle');
  const contactEl = document.getElementById('form-contact');

  if (meta.organizer) {
    organizerEl.textContent = meta.organizer;
  } else {
    organizerEl.hidden = true;
  }

  titleEl.textContent = meta.title || 'Formulir Pendaftaran';
  subtitleEl.textContent = meta.subtitle || '';
  contactEl.textContent = meta.contactInfo || '';

  setupInAppBrowserBanner();

  const draftData = loadFormDraft();
  if (draftData) {
    const draftNoticeEl = document.getElementById('draft-notice');
    if (draftNoticeEl) draftNoticeEl.hidden = false;
  }

  renderDynamicFields(draftData);
  renderPaymentSection();
  setupUploadSection();

  const formCard = document.getElementById('form-card');
  if (formCard) formCard.hidden = false;

  const formEl = document.getElementById('registration-form');
  const errorSummaryEl = document.getElementById('form-error-summary');

  formEl.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (isSubmitting) return;

    errorSummaryEl.hidden = true;
    errorSummaryEl.textContent = '';

    const answers = collectAnswers();
    const { isValid, firstInvalidElement } = validateAllInputs(answers);

    if (!isValid) {
      errorSummaryEl.textContent = 'Mohon periksa dan lengkapi kolom yang ditandai merah di bawah ini.';
      errorSummaryEl.hidden = false;
      if (firstInvalidElement) {
        firstInvalidElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (typeof firstInvalidElement.focus === 'function') {
          firstInvalidElement.focus({ preventScroll: true });
        }
      }
      return;
    }

    // Simpan draf teks sementara sebelum mengirim (untuk pemulihan jika jaringan gagal)
    saveFormDraft(answers);
    setSubmitLoadingState(true);

    try {
      // Delegasi pengiriman HTTP & navigasi state ke modul api-client.js
      await submitForm({
        config: FORM_CONFIG,
        answers,
        attachment: processedAttachment,
        onSuccess: () => {
          clearFormDraft();
        }
      });
    } catch (err) {
      // Fallback jika api-client.js melempar galat sinkron sebelum navigasi
      setSubmitLoadingState(false);
      errorSummaryEl.textContent = err?.message || 'Gagal memproses pengiriman formulir.';
      errorSummaryEl.hidden = false;
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initFormPage);
} else {
  initFormPage();
}
