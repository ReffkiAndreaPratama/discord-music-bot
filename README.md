# Bot Discord Pemutar Musik

Bot musik YouTube untuk Discord dengan **slash command**, antrean per server, dan kontrol voice. Dibuat dengan TypeScript, discord.js v14, @discordjs/voice, dan @distube/ytdl-core v5.

## Fitur

- `/play` menerima **judul**, kata kunci, atau **URL YouTube** (termasuk Shorts/live).
- Antrean per server + opsi menyisipkan lagu di posisi berikutnya.
- Stream audio langsung (tanpa download ke disk), volume bisa diatur per server.
- Otomatis lanjut ke lagu berikutnya, termasuk saat stream error.
- Keluar otomatis dari voice setelah idle (default 5 menit).
- FFmpeg dibundel lewat `ffmpeg-static`; tidak perlu install FFmpeg manual.
- Tidak memakai privileged intent — cukup **Guilds** + **GuildVoiceStates**.

## Perintah

| Perintah | Fungsi |
| --- | --- |
| `/play query:<judul/URL> [next:true]` | Putar lagu, atau sisipkan sebagai lagu berikutnya |
| `/skip` | Lewati lagu saat ini |
| `/pause` | Jeda |
| `/resume` | Lanjutkan |
| `/stop` | Hentikan, kosongkan antrean, keluar dari voice |
| `/volume persen:<0-150>` | Atur volume (100 = normal) |
| `/queue` | Lihat lagu yang diputar + 10 antrean berikutnya |
| `/nowplaying` | Detail lagu, status, volume, waktu berjalan |
| `/help` | Panduan di dalam Discord |

Untuk perintah kontrol, kamu harus berada di **voice channel yang sama** dengan bot.

## Kebutuhan

- **Node.js 22.22.2+** (atau 24.15+/26+). Batasan ini berasal dari `@distube/ytdl-core` 5 dan `@discordjs/voice` 0.19.
- npm 10+
- Bot Discord + server tes
- Tidak perlu FFmpeg manual; `ffmpeg-static` menyertakan binary Linux/Windows/macOS saat `npm install`.

## Setup

### 1. Buat aplikasi Discord

1. Buka [Discord Developer Portal](https://discord.com/developers/applications) → **New Application**.
2. Buka tab **Bot** → **Reset Token** → salin tokennya.
3. Buka tab **General Information** → salin **Application ID**.
4. Tidak perlu mengaktifkan privileged intent apa pun.

### 2. Undang bot ke server

Cara termudah: jalankan bot dulu, lalu buka URL undangan yang dicetak di console. Atau susun manual:

```text
https://discord.com/oauth2/authorize?client_id=CLIENT_ID_KAMU&permissions=3230720&scope=bot%20applications.commands
```

Izin yang dipakai (`3230720`): View Channels, Send Messages, Embed Links, Read Message History, Connect, Speak. Ganti `CLIENT_ID_KAMU` dengan Application ID.

> Disarankan mengundang bot **sebelum** `npm run deploy` jika memakai `DISCORD_GUILD_ID`, karena command guild didaftarkan ke server tersebut.

### 3. Konfigurasi

```bash
npm install
cp .env.example .env      # Windows: copy .env.example .env
```

Edit `.env`:

```env
DISCORD_TOKEN=token-dari-tab-bot
DISCORD_CLIENT_ID=application-id
DISCORD_GUILD_ID=id-server-tes-opsional
```

`DISCORD_GUILD_ID` opsional tetapi **sangat disarankan saat development**: command langsung muncul dan update-nya instan. Kalau kosong, command didaftarkan global dan bisa butuh beberapa menit sampai muncul.

Cara mendapat Guild ID: Discord → Settings → Advanced → Developer Mode ON → klik kanan server → **Copy Server ID**.

### 4. Daftarkan slash command

```bash
npm run deploy
```

Jalankan ulang perintah ini setiap kali nama/opsi command berubah.

### 5. Jalankan bot

```bash
npm run dev
```

Lalu masuk voice channel dan coba:

```text
/play query:lofi hip hop radio
```

## Environment

| Variabel | Wajib | Default | Keterangan |
| --- | --- | --- | --- |
| `DISCORD_TOKEN` | Ya | — | Token bot |
| `DISCORD_CLIENT_ID` | Untuk deploy | — | Application ID |
| `DISCORD_GUILD_ID` | Tidak | global | Daftarkan command hanya di server ini |
| `DEFAULT_VOLUME` | Tidak | `0.6` | Volume awal, `0`–`2` |
| `IDLE_LEAVE_SECONDS` | Tidak | `300` | Waktu tunggu sebelum keluar voice saat antrean habis |
| `MAX_QUEUE` | Tidak | `100` | Batas jumlah lagu per antrean |
| `YOUTUBE_COOKIE` | Tidak | — | Cookie YouTube untuk mengurangi error 403/age-restricted |

## Script

```bash
npm run dev        # auto-reload (tsx watch)
npm run deploy     # daftarkan slash command
npm run typecheck  # cek tipe
npm run build      # compile ke dist/
npm start          # jalankan hasil build
```

## Cara kerja

```text
Slash command
   │
   ▼
commands/play.ts ──► music/youtube.ts
   │                   ├─ parseVideoId / ytdl.search
   │                   └─ ytdl.getInfo → judul, durasi, thumbnail
   ▼
music/manager.ts
   ├─ joinVoiceChannel (satu koneksi per server)
   ├─ antrean Track[]
   ├─ createAudioResource(ytdl.download(...), StreamType.Arbitrary)
   │      └─ FFmpeg (ffmpeg-static) transcode ke Opus
   └─ AudioPlayer → VoiceConnection
```

- `@discordjs/voice` menangani encoder Opus dan enkripsi voice (lewat `libsodium-wrappers`).
- Karena volume per server memakai `inlineVolume`, audio di-decode ke PCM lalu di-encode lagi dengan `opusscript` (pure JS). Untuk bot besar, pasang `@discordjs/opus` (native, lebih cepat) — prism-media otomatis memprioritaskannya.
- `@distube/ytdl-core` v5 menangani refresh URL, PO token, dan retry 403.
- Sisa antrean disimpan ke `data/queues.json` (atomik, sampai 7 hari) dan dipulihkan saat `/play` berikutnya; koneksi voice tidak bisa di-restore. Lihat `src/music/store.ts`.
- `MusicManager` menyimpan satu antrean per guild dan mencegah dua perpindahan lagu bersamaan.

## Troubleshooting

### Slash command tidak muncul

- Sudah `npm run deploy`? Cek output tanpa error.
- Kalau memakai `DISCORD_GUILD_ID`, pastikan bot sudah ada di server itu.
- Restart client Discord (Ctrl+R), command global bisa telat beberapa menit.
- Pastikan scope undangan mencakup `applications.commands`.

### Bot join voice tapi tidak ada suara

- Cek log: harus ada `[music] ... memutar "..."`.
- Pastikan `ffmpeg-static` terpasang (ikut `npm install`). Coba `npx tsx -e 'import("./src/ffmpeg.ts")'` atau cek file `node_modules/ffmpeg-static/ffmpeg`.
- Coba `/volume persen:100`.
- Beberapa host memblokir UDP untuk voice. Cek firewall; voice Discord membutuhkan UDP keluar.

### `403`, `Sign in to confirm you're not a bot`, atau `Video unavailable`

YouTube sering memblokir IP datacenter/VPS. Urutan yang bisa dicoba:

1. Isi `YOUTUBE_COOKIE` di `.env` dengan cookie dari browser yang sudah login YouTube. Library menerima header `Cookie` atau ekspor format Netscape. Gunakan akun cadangan, bukan akun utama.
2. Update dependency: `npm update @distube/ytdl-core`.
3. Jalankan di jaringan rumahan/residential, atau tambahkan proxy dengan mengubah opsi `fetch` pada instance `Ytdl` di `src/music/youtube.ts`.
4. Untuk video age-restricted, cookie dari akun yang bisa membuka video tersebut biasanya diperlukan.

Cookie bisa kedaluwarsa; perbarui kalau error muncul lagi. Jangan commit cookie ke Git.

### Bot keluar sendiri

Itu fitur idle leave. Naikkan `IDLE_LEAVE_SECONDS` kalau ingin bot bertahan lebih lama.

### Antrean setelah restart

Sisa antrean + volume disimpan di `QUEUE_FILE` (default `./data/queues.json`) sampai 7 hari. Saat `/play` berikutnya, antrean lama dipulihkan; lagu yang sedang diputar tidak dipulihkan, dan kamu harus masuk voice lagi. `/stop` menghapus snapshot.

## Batasan

- Satu antrean per server; belum ada playlist, seek, loop, atau tombol interaktif.
- Video yang dibatasi YouTube (umur/region/DRM) bisa gagal walau URL valid.
- Kualitas audio mengikuti stream terbaik yang tersedia; Discord tetap men-transcode.
- Perintah global butuh waktu propagasi; pakai guild command saat development.
- Gunakan hanya untuk konten yang kamu berhak putar dan patuhi ToS YouTube/Discord.

## Produksi

```bash
npm ci
npm run build
npm run deploy   # kalau command berubah
npm start
```

Contoh pm2:

```bash
npm i -g pm2
pm2 start dist/index.js --name bot-musik
pm2 save
```

Pastikan `node_modules/ffmpeg-static/ffmpeg` ada di deployment (tidak diabaikan oleh `.gitignore` karena berada di `node_modules` hasil `npm ci`).
