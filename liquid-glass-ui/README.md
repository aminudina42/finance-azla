# Liquid Glass UI · CatatKeluarga

## Liquid Glass di aplikasi

Flag build `NEXT_PUBLIC_LIQUID_GLASS` nonaktif secara default. Untuk mencoba di sesi PowerShell lokal dari root repo, jalankan

```powershell
$env:NEXT_PUBLIC_LIQUID_GLASS = "true"
npm run dev
```

Setelah login, buka Beranda dan pilih ikon pengaturan di sebelah lonceng. Pilihan disimpan di `catatkeluarga.appearance.v2`. Dock tampil di Beranda, Input dan Setting. Tombol tambah dan Setting tetap menuju `/input` dan `/manager`. Saat flag aktif, zoom viewport tersedia di seluruh aplikasi.

| Area | Cakupan |
| --- | --- |
| Navigasi | Tema, material, dock, header, modal, indikator pemuatan dan pesan keluar |
| Keuangan | Input, Saku, Dompet, detail pos dan utang |
| Pengelolaan | Menu, Setting, notifikasi, laporan dan struk. Kasir mengarah ke struk |
| Keluarga | Kendaraan, kesehatan, wisata, ART, laporan masalah, dukungan, login dan onboarding |

Gaya modul dibatasi dengan atribut `data-module` pada shell. Rute yang berakhir dengan `/print` dan `/cetak` tidak mendapatkan atribut tema atau versi UI. Uji hasil cetak thermal, A4 dan wisata pada perangkat sasaran sebelum peluncuran.

Untuk rollback, set flag ke `false` dan restart server dev atau build ulang sebelum deploy. Preferensi tetap tersimpan. Tidak ada migrasi data.

Untuk uji komponen setelah instalasi dependensi di bawah, jalankan `npx playwright install webkit` lalu `npm run test:pilot` dari folder ini. Chrome dan WebKit merender komponen Beranda, header, modal dan navigasi dengan data sintetis. Halaman modul memakai contoh struktur HTML dengan kelas dari aplikasi. Tes membandingkan piksel Beranda sebelum dan sesudah pemuatan stylesheet saat flag mati. Tes juga memeriksa tautan, reflow, penyembunyian nominal, persistensi, Back, Escape, Home, fokus input dan pengecualian rute cetak. Chrome menguji emulasi pengurangan transparansi. Uji ini belum meliputi alur lengkap dengan sesi login nyata atau perangkat fisik.

## Prototipe mandiri

Prototipe fase 00 untuk tinjauan LG-22. Buka [index.html](index.html) di Chrome setelah build. File ini mandiri, tanpa server, login atau koneksi Supabase. Prototipe berada di luar app/ dan public/. Aplikasi utama tetap memakai UI lama.

- Ikon pengaturan di kanan atas membuka tema dan material. Preferensi memakai kunci lg-demo.* jika penyimpanan lokal tersedia.
- Tombol mata menyembunyikan nominal. Tombol tambah mencatat simulasi pengeluaran. Muat ulang untuk mereset transaksi dan status privasi.
- Menu dan pintasan hanya membuka ringkasan contoh. Home menggulir ke atas. Tidak ada navigasi ke akun nyata.

## Reproduksi

Dari root dengan dependensi aplikasi terpasang, jalankan perintah berikut.

```sh
cd liquid-glass-ui
npm ci
npm run build
npx playwright install ffmpeg
npm test
npm test -- --quick --compare
```

Tes memakai Google Chrome terpasang. npm test menulis ulang bukti lokal di evidence/. Untuk memeriksa perubahan terhadap hasil yang sudah ada, jalankan langsung perintah terakhir. Gunakan mesin dan versi browser yang sama. Pemeriksaan membandingkan piksel PNG persis. Rekaman WebM, hasil pengukuran JSON dan HTML hasil build diabaikan Git.

## Cakupan

26 tangkapan layar mencakup lebar 320 sampai 1280 px, dua tema, tiga material, posisi gulir, modal, privasi dan emulasi cetak prototipe. Pengujian juga memeriksa fokus, jumlah blur, persistensi, pengeluaran simulasi dan overflow pada ukuran teks 200%. Pengukuran kontras terbatas pada label dock. Data timing berasal dari Chrome desktop headless. Hasil tersebut belum mencakup performa ponsel, perangkat bantu, cetak produksi atau persetujuan desain.
