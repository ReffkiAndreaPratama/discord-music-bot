import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ffmpegPath = require("ffmpeg-static") as string | null;

// prism-media / @discordjs/voice mencari binary lewat env ini.
// Dengan ffmpeg-static, pengguna tidak perlu meng-install ffmpeg di sistem.
if (ffmpegPath) {
  process.env.FFMPEG_PATH = ffmpegPath;
} else {
  console.warn(
    "[audio] ffmpeg-static tidak tersedia. Pastikan ffmpeg terpasang di PATH agar musik bisa diputar.",
  );
}
