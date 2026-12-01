import type { AudioPlayer, VoiceConnection } from "@discordjs/voice";

export interface Track {
  title: string;
  url: string;
  /** Durasi yang sudah diformat, contoh "3:45". */
  duration: string;
  thumbnail?: string;
  requestedBy: string;
  requestedById: string;
}

export interface GuildQueue {
  tracks: Track[];
  player: AudioPlayer;
  connection: VoiceConnection;
  textChannelId: string;
  /** 0..2 (1 = 100%). */
  volume: number;
  current?: Track;
  transitioning: boolean;
  idleTimer?: NodeJS.Timeout;
}
