import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { config } from "../config.js";
import type { Track } from "../types.js";

export interface StoredQueue {
  guildId: string;
  textChannelId: string;
  tracks: Track[];
  volume: number;
  savedAt: number;
}

interface PersistedQueues {
  version: 1;
  guilds: StoredQueue[];
}

const FILE = process.env.QUEUE_FILE?.trim() || resolve(process.cwd(), "data", "queues.json");
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1_000;

function validTrack(value: unknown): value is Track {
  if (typeof value !== "object" || value === null) return false;
  const track = value as Partial<Track>;
  return (
    typeof track.title === "string" &&
    typeof track.url === "string" &&
    typeof track.duration === "string" &&
    typeof track.requestedBy === "string" &&
    typeof track.requestedById === "string"
  );
}

/** Antrean yang sedang tidak aktif disimpan ke JSON agar selamat dari restart. */
class QueueStore {
  private readonly data = new Map<string, StoredQueue>();

  load(): void {
    if (!existsSync(FILE)) return;
    try {
      const parsed = JSON.parse(readFileSync(FILE, "utf8")) as Partial<PersistedQueues>;
      if (parsed.version !== 1 || !Array.isArray(parsed.guilds)) return;

      const now = Date.now();
      for (const raw of parsed.guilds) {
        if (
          typeof raw?.guildId !== "string" ||
          !Array.isArray(raw.tracks) ||
          !Number.isFinite(raw.savedAt) ||
          now - raw.savedAt > MAX_AGE_MS
        ) {
          continue;
        }

        const tracks = raw.tracks.filter(validTrack).slice(0, config.maxQueue);
        if (tracks.length === 0) continue;

        this.data.set(raw.guildId, {
          guildId: raw.guildId,
          textChannelId:
            typeof raw.textChannelId === "string" ? raw.textChannelId : "",
          tracks,
          volume:
            typeof raw.volume === "number" && Number.isFinite(raw.volume)
              ? Math.min(2, Math.max(0, raw.volume))
              : config.defaultVolume,
          savedAt: raw.savedAt,
        });
      }
    } catch (error) {
      console.error(`[queue] Gagal membaca ${FILE}, data diabaikan:`, error);
    }
  }

  get(guildId: string): StoredQueue | undefined {
    const snapshot = this.data.get(guildId);
    if (!snapshot) return undefined;
    if (Date.now() - snapshot.savedAt > MAX_AGE_MS) {
      this.data.delete(guildId);
      this.save();
      return undefined;
    }
    return snapshot;
  }

  set(snapshot: StoredQueue): void {
    if (!snapshot.tracks.length) {
      this.delete(snapshot.guildId);
      return;
    }
    this.data.set(snapshot.guildId, { ...snapshot, savedAt: Date.now() });
    this.save();
  }

  delete(guildId: string): void {
    if (this.data.delete(guildId)) this.save();
  }

  private save(): void {
    const payload: PersistedQueues = {
      version: 1,
      guilds: [...this.data.values()],
    };

    try {
      mkdirSync(dirname(FILE), { recursive: true });
      const temp = `${FILE}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify(payload, null, 2), "utf8");
      renameSync(temp, FILE);
    } catch (error) {
      console.error(`[queue] Gagal menyimpan ${FILE}:`, error);
    }
  }
}

export const queueStore = new QueueStore();
