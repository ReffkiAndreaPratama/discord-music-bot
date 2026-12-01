import {
  AudioPlayerStatus,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
} from "@discordjs/voice";
import type {
  Client,
  Guild,
  TextChannel,
  VoiceBasedChannel,
} from "discord.js";
import { config } from "../config.js";
import type { GuildQueue, Track } from "../types.js";
import { formatPercent } from "../utils/format.js";
import { createAudioStream } from "./youtube.js";
import { queueStore, type StoredQueue } from "./store.js";

export interface EnqueueResult {
  queue: GuildQueue;
  /** 0 berarti langsung diputar, 1+ berarti posisi dalam antrean. */
  position: number;
  started: boolean;
}

/**
 * Satu antrean per server. Semua akses ke Map dilakukan di event loop Node,
 * jadi tidak perlu lock; flag `transitioning` mencegah dua perpindahan lagu sekaligus.
 */
export class MusicManager {
  private readonly queues = new Map<string, GuildQueue>();

  constructor(private readonly client: Client) {}

  get(guildId: string): GuildQueue | undefined {
    return this.queues.get(guildId);
  }

  /** Antrean tersimpan untuk guild yang saat ini tidak aktif. */
  getSnapshot(guildId: string): StoredQueue | undefined {
    return queueStore.get(guildId);
  }

  async enqueue(
    guild: Guild,
    voiceChannel: VoiceBasedChannel,
    textChannelId: string,
    track: Track,
    playNext = false,
  ): Promise<EnqueueResult> {
    const queue = await this.getOrCreateQueue(guild, voiceChannel, textChannelId);
    queue.textChannelId = textChannelId;
    this.clearIdleTimer(queue);

    if (queue.tracks.length + (queue.current ? 1 : 0) >= config.maxQueue) {
      throw new Error(
        `Antrean sudah penuh (maksimal ${config.maxQueue} lagu). Tunggu beberapa lagu selesai dulu.`,
      );
    }

    if (playNext) {
      queue.tracks.unshift(track);
    } else {
      queue.tracks.push(track);
    }

    if (queue.player.state.status === AudioPlayerStatus.Idle && !queue.transitioning) {
      await this.advance(guild.id);
    }

    this.persist(guild.id, queue);

    if (queue.current === track) {
      return { queue, position: 0, started: true };
    }

    const index = queue.tracks.indexOf(track);
    return {
      queue,
      position: index >= 0 ? index + 1 : 0,
      started: false,
    };
  }

  /** Mengembalikan lagu yang dilewati, atau undefined jika tidak ada yang diputar. */
  skip(guildId: string): Track | undefined {
    const queue = this.queues.get(guildId);
    if (!queue?.current) return undefined;
    const skipped = queue.current;
    queue.player.stop(true);
    return skipped;
  }

  pause(guildId: string): boolean {
    return this.queues.get(guildId)?.player.pause() ?? false;
  }

  resume(guildId: string): boolean {
    return this.queues.get(guildId)?.player.unpause() ?? false;
  }

  setVolume(guildId: string, volume: number): number | undefined {
    const queue = this.queues.get(guildId);
    if (!queue) return undefined;

    queue.volume = Math.min(2, Math.max(0, volume));
    const state = queue.player.state;
    if ("resource" in state) {
      state.resource.volume?.setVolume(queue.volume);
    }
    this.persist(guildId, queue);
    return queue.volume;
  }

  getVolume(guildId: string): number | undefined {
    return this.queues.get(guildId)?.volume;
  }

  /** Hentikan lagu, kosongkan antrean, dan keluar dari voice channel. */
  stop(guildId: string): boolean {
    const queue = this.queues.get(guildId);
    if (!queue) return false;

    this.queues.delete(guildId);
    queueStore.delete(guildId);
    this.clearIdleTimer(queue);
    queue.tracks = [];
    queue.current = undefined;
    queue.player.stop(true);
    queue.connection.destroy();
    return true;
  }

  destroyAll(): void {
    // Saat shutdown: simpan sisa antrean, jangan hapus snapshot.
    for (const [guildId, queue] of [...this.queues.entries()]) {
      this.clearIdleTimer(queue);
      this.persist(guildId, queue);
      this.queues.delete(guildId);
      queue.player.stop(true);
      queue.connection.destroy();
    }
    this.queues.clear();
  }

  private async getOrCreateQueue(
    guild: Guild,
    voiceChannel: VoiceBasedChannel,
    textChannelId: string,
  ): Promise<GuildQueue> {
    const existing = this.queues.get(guild.id);
    if (existing) return existing;

    const connection = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfDeaf: true,
    });

    const player = createAudioPlayer({
      behaviors: { noSubscriber: NoSubscriberBehavior.Pause },
    });

    const queue: GuildQueue = {
      tracks: [],
      player,
      connection,
      textChannelId,
      volume: config.defaultVolume,
      transitioning: false,
    };

    player.on(AudioPlayerStatus.Idle, (oldState) => {
      // Lanjut ke lagu berikutnya saat lagu selesai, gagal buffer, atau di-skip.
      if (oldState.status !== AudioPlayerStatus.Idle) {
        void this.advance(guild.id);
      }
    });

    player.on("error", (error) => {
      console.error(`[music] Audio player error di guild ${guild.id}:`, error);
      void this.notify(
        guild.id,
        "⚠️ Terjadi error saat memutar lagu. Mencoba lagu berikutnya...",
      );
    });

    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        this.destroy(guild.id, connection);
      }
    });

    connection.on(VoiceConnectionStatus.Destroyed, () => {
      const current = this.queues.get(guild.id);
      if (current?.connection === connection) {
        this.clearIdleTimer(current);
        this.queues.delete(guild.id);
      }
    });

    connection.subscribe(player);
    this.queues.set(guild.id, queue);

    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 15_000);
    } catch {
      connection.destroy();
      if (this.queues.get(guild.id) === queue) this.queues.delete(guild.id);
      throw new Error(
        "Gagal terhubung ke voice channel. Cek izin Connect/Speak dan coba lagi.",
      );
    }

    const restored = queueStore.get(guild.id);
    if (restored) {
      queue.tracks.push(...restored.tracks.slice(0, config.maxQueue));
      queue.volume = restored.volume;
      if (restored.textChannelId) queue.textChannelId = restored.textChannelId;
      queueStore.delete(guild.id);
      console.log(
        `[music] ${guild.id}: memulihkan ${queue.tracks.length} lagu dari antrean tersimpan.`,
      );
    }

    return queue;
  }

  private async advance(guildId: string): Promise<void> {
    const queue = this.queues.get(guildId);
    if (!queue || queue.transitioning) return;
    if (queue.player.state.status !== AudioPlayerStatus.Idle) return;

    queue.transitioning = true;
    try {
      const track = queue.tracks.shift();
      this.persist(guildId, queue);
      if (!track) {
        queue.current = undefined;
        this.scheduleIdleLeave(guildId, queue);
        return;
      }

      queue.current = track;
      const stream = createAudioStream(track.url);
      const resource = createAudioResource(stream, {
        inputType: StreamType.Arbitrary,
        inlineVolume: true,
        metadata: track,
      });
      resource.volume?.setVolume(queue.volume);

      // Error stream diteruskan ke event "error" milik player.
      stream.on("error", (error) => {
        console.error(`[music] Stream error untuk "${track.title}":`, error);
      });

      this.clearIdleTimer(queue);
      queue.player.play(resource);

      console.log(
        `[music] ${guildId}: memutar "${track.title}" (volume ${formatPercent(queue.volume)}).`,
      );
    } catch (error) {
      console.error(`[music] Gagal memutar lagu berikutnya di guild ${guildId}:`, error);
      void this.notify(guildId, "⚠️ Gagal memutar lagu. Mencoba lagu berikutnya...");
      queue.transitioning = false;
      // Coba lagu selanjutnya tanpa rekursi tak terbatas.
      setImmediate(() => void this.advance(guildId));
      return;
    } finally {
      queue.transitioning = false;
    }
  }

  private scheduleIdleLeave(guildId: string, queue: GuildQueue): void {
    this.clearIdleTimer(queue);
    void this.notify(
      guildId,
      `⏹️ Antrean selesai. Aku akan keluar dari voice channel dalam ${Math.round(
        config.idleLeaveMs / 1_000,
      )} detik kalau tidak ada lagu baru.`,
    );

    queue.idleTimer = setTimeout(() => {
      const current = this.queues.get(guildId);
      if (current && !current.current && current.tracks.length === 0) {
        this.stop(guildId);
      }
    }, config.idleLeaveMs);
  }

  private clearIdleTimer(queue: GuildQueue): void {
    if (queue.idleTimer) {
      clearTimeout(queue.idleTimer);
      queue.idleTimer = undefined;
    }
  }

  private destroy(guildId: string, connection: GuildQueue["connection"]): void {
    const queue = this.queues.get(guildId);
    if (!queue || queue.connection !== connection) {
      connection.destroy();
      return;
    }
    this.queues.delete(guildId);
    this.persist(guildId, queue);
    this.clearIdleTimer(queue);
    queue.player.stop(true);
    connection.destroy();
  }

  private persist(guildId: string, queue: GuildQueue): void {
    queueStore.set({
      guildId,
      textChannelId: queue.textChannelId,
      tracks: [...queue.tracks],
      volume: queue.volume,
      savedAt: Date.now(),
    });
  }

  private async notify(guildId: string, content: string): Promise<void> {
    const queue = this.queues.get(guildId);
    if (!queue) return;

    try {
      const channel = await this.client.channels.fetch(queue.textChannelId);
      if (!channel?.isTextBased() || channel.isDMBased()) return;
      await (channel as TextChannel).send(content);
    } catch (error) {
      console.error(`[music] Gagal mengirim notifikasi ke guild ${guildId}:`, error);
    }
  }
}
