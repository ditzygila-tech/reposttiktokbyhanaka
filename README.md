# Kliring — Panel Repost TikTok

Alat lokal untuk menghapus repost TikTok di akun sendiri, dengan tampilan
panel kendali sendiri (bukan command line). Tidak ada server publik, tidak
ada data yang dikirim ke pihak ketiga mana pun — semuanya jalan di
komputer kamu.

## Instalasi

```
cd tiktok-clearance
npm install
```

`npm install` otomatis menjalankan `playwright install chromium` lewat
postinstall. Kalau gagal, jalankan manual:

```
npx playwright install chromium
```

## Menjalankan

```
npm start
```

Buka `http://localhost:4173` di browser kamu. Itu panel kendalinya.

## Alur pakai

1. Isi kolom **akun tiktok** dengan username (tanpa @), klik **Buka
   Browser & Login**. Sebuah jendela Chromium akan terbuka ke profil
   kamu.
2. Login manual di jendela Chromium itu — disarankan pakai QR code,
   bukan ketik password langsung. Session disimpan di folder
   `session/` supaya lain kali tidak perlu login ulang.
3. Setelah halaman profil terbuka dan kamu sudah di tab Reposts,
   balik ke panel kendali, atur target sesi dan jeda kalau perlu,
   lalu klik **Mulai Proses**.
4. Counter dan catatan proses di panel akan update langsung selagi
   repost dihapus satu per satu.
5. Klik **Hentikan** kapan saja untuk berhenti dengan aman.

## Catatan

- TikTok bisa mengubah struktur halaman mereka kapan saja. Kalau
  catatan proses sering menyebutkan elemen tidak ditemukan, perlu
  buka `server.js` dan sesuaikan selector pada bagian yang menangani
  tab Reposts, ikon share, dan tombol hapus.
- Target sesi dan rentang jeda sengaja dibuat konservatif. Menjalankan
  beberapa sesi terpisah (hari berbeda) lebih aman daripada memaksa
  satu sesi besar tanpa jeda.
- Folder `session/` berisi data login kamu sendiri secara lokal.
  Jangan unggah folder itu ke mana pun.
