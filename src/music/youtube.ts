import {
  Quality,
  SearchType,
  Ytdl,
  parseVideoId,
  type VideoInfo,
} from "@distube/ytdl-core";
import type { Readable } from "node:stream";
import { config } from "../config.js";
import { formatSeconds } from "../utils/format.js";

/** Satu instance dipakai bersama agar visitor data & PO token bisa dipakai ulang. */
const ytdl = new Ytdl({
  cookie: config.youtubeCookie,
});

export interface ResolvedTrack {
  title: string;
  url: string;
  duration: string;
  thumbnail?: string;
}

function bestThumbnail(thumbnails: readonly { url: string; width?: number }[]): string | undefined {
  if (thumbnails.length === 0) return undefined;
  return [...thumbnails]
    .sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url;
}

function fromInfo(info: VideoInfo): ResolvedTrack {
  const details = info.videoDetails;
  return {
    title: details.title,
    url: details.url,
    duration: details.isLive ? "LIVE" : formatSeconds(details.lengthSeconds),
    thumbnail: bestThumbnail(details.thumbnails),
  };
}

/**
 * Menerima URL YouTube, ID video, atau kata kunci pencarian.
 * Melempar error yang ramah jika lagu tidak ditemukan.
 */
export async function resolveTrack(query: string): Promise<ResolvedTrack> {
  const input = query.trim();
  if (!input) throw new Error("Masukkan judul lagu atau URL YouTube.");

  const videoId = parseVideoId(input);
  if (videoId) {
    const info = await ytdl.getInfo(videoId);
    return fromInfo(info);
  }

  const results = await ytdl.search(input, { limit: 1, type: SearchType.Video });
  const first = results[0];
  if (!first) throw new Error("Lagu tidak ditemukan. Coba kata kunci lain.");

  return {
    title: first.title,
    url: first.url,
    duration:
      first.isLive || !first.lengthSeconds
        ? "LIVE"
        : formatSeconds(first.lengthSeconds),
    thumbnail: bestThumbnail(first.thumbnails),
  };
}

/**
 * Stream audio terbaik. ytdl-core v5 menangani refresh URL/403 dan PO token otomatis.
 * FFmpeg (dari ffmpeg-static) yang melakukan transcode ke Opus untuk Discord.
 */
export function createAudioStream(url: string): Readable {
  return ytdl.download(url, {
    quality: Quality.HighestAudio,
    highWaterMark: 1 << 25,
  });
}
