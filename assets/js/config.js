/**
 * ============================================================================
 * KONFIGURASI TERPUSAT — MASTER WEB FORMULIR (Single Source of Truth)
 * ============================================================================
 * Petunjuk Penyelenggara / Admin:
 * 1. Ubah `status.isOpen` menjadi `false` untuk menutup pendaftaran secara instan.
 * 2. Pastikan `metadata.formId`, pengaturan `upload`, dan daftar `fields`
 *    SELALU SINKRON dengan `SERVER_SCHEMA` pada berkas `gas/Code.gs`.
 * 3. Gambar QRIS statis WAJIB disimpan di dalam folder `./assets/img/`
 *    (dilarang menggunakan URL eksternal http/https).
 * ============================================================================
 */

export const FORM_CONFIG = {
  // Kontrol status buka/tutup pendaftaran
  status: {
    isOpen: true,
    closedTitle: 'Pendaftaran Telah Ditutup',
    closedMessage: 'Mohon maaf, periode pendaftaran telah berakhir atau kuota peserta telah terpenuhi.'
  },

  // Identitas & informasi acara
  metadata: {
    formId: 'event-reg-2026-11',
    title: 'Registrasi Seminar Nasional Teknologi 2026',
    subtitle: 'Lengkapi data diri dan bukti pembayaran di bawah ini.',
    organizer: 'Panitia Pelaksana',
    contactInfo: 'WhatsApp Admin: 0812-0000-0000',
    successMessage: 'Data pendaftaran Anda telah berhasil tercatat di sistem kami.',
    followUpLink: 'https://chat.whatsapp.com/contoh-grup-peserta',
    followUpLabel: 'Gabung Grup Koordinasi Peserta'
  },

  // Konfigurasi endpoint Google Apps Script (/exec)
  api: {
    endpointUrl: 'https://script.google.com/macros/s/AKfycbwN0rh-k5h8UMpVTjl7vgZR_i-f8g6zS3sb9oDlhcaLSwu3Q29f6xFRPOvz3-jbpPfgxQ/exec',
    timeoutMs: 25000
  },

  // Pengaturan pembayaran QRIS Statis (setel enabled: false untuk acara gratis)
  payment: {
    enabled: true,
    amount: 50000,
    formattedAmount: 'Rp 50.000',
    merchantName: 'PANITIA SEMINAR NASIONAL',
    qrisImagePath: './assets/img/qris-statis.webp',
    instructions: 'Pindai kode QRIS di atas menggunakan aplikasi m-Banking atau e-Wallet, lalu unggah tangkapan layar bukti pembayaran.'
  },

  // Pengaturan unggah gambar & parameter kompresi sisi klien
  upload: {
    enabled: true,
    required: true,
    fieldKey: 'bukti_pembayaran',
    label: 'Unggah Bukti Pembayaran',
    helperText: 'Format JPG, PNG, atau WebP. Maksimal 5 MB.',
    maxRawSizeBytes: 5242880, // 5 MB (5 * 1024 * 1024)
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    compression: {
      maxDimensionPx: 1280,
      quality: 0.75,
      outputMimeType: 'image/jpeg'
    }
  },

  // Definisi daftar kolom formulir dinamis
  // Tipe yang didukung: 'text', 'number', 'email', 'select', 'radio', 'checkbox', 'textarea'
  fields: [
    {
      id: 'nama_lengkap',
      type: 'text',
      label: 'Nama Lengkap (Beserta Gelar)',
      placeholder: 'Contoh: Budi Santoso, S.Kom.',
      required: true,
      validation: {
        minLength: 3,
        maxLength: 100
      }
    },
    {
      id: 'nomor_whatsapp',
      type: 'number',
      label: 'Nomor WhatsApp Aktif',
      placeholder: 'Contoh: 081234567890',
      required: true,
      validation: {
        minLength: 9,
        maxLength: 15
      }
    },
    {
      id: 'alamat_email',
      type: 'email',
      label: 'Alamat Email',
      placeholder: 'nama@domain.com',
      required: true,
      validation: {
        maxLength: 120
      }
    },
    {
      id: 'kategori_peserta',
      type: 'select',
      label: 'Kategori Peserta',
      placeholder: '-- Pilih Kategori --',
      required: true,
      options: ['Mahasiswa', 'Umum', 'Akademisi / Dosen']
    },
    {
      id: 'sesi_kehadiran',
      type: 'radio',
      label: 'Mode Kehadiran',
      required: true,
      options: ['Luring (Offline)', 'Daring (Zoom)']
    },
    {
      id: 'minat_topik',
      type: 'checkbox',
      label: 'Topik yang Diminati (Boleh pilih lebih dari satu)',
      required: false,
      options: ['Cloud Architecture', 'AI Engineering', 'Cybersecurity']
    },
    {
      id: 'catatan_tambahan',
      type: 'textarea',
      label: 'Catatan / Kebutuhan Khusus',
      placeholder: 'Tuliskan catatan jika ada (opsional)',
      required: false,
      validation: {
        maxLength: 500
      }
    }
  ]
};
