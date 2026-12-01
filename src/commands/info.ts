import { EmbedBuilder, SlashCommandBuilder } from "discord.js";
import type { Command } from "./types.js";
import { colors, UserError } from "./helpers.js";
import {
  formatPercent,
  formatSeconds,
  truncate,
} from "../utils/format.js";
import type { Track } from "../types.js";

function trackLink(track: Track): string {
  const safeTitle = track.title.replaceAll("]", "\\]");
  return `[${safeTitle}](${track.url})`;
}

export const queueCommand: Command = {
  data: new SlashCommandBuilder()
    .setName("queue")
    .setDescription("Lihat antrean lagu saat ini"),
  async execute(interaction, manager) {
    await interaction.deferReply();

    const guildId = interaction.guildId!;
    const live = manager.get(guildId);
    const snapshot = live ? undefined : manager.getSnapshot(guildId);
    const current = live?.current;
    const tracks = live?.tracks ?? snapshot?.tracks ?? [];

    if (!current && tracks.length === 0) {
      throw new UserError(
        "Antrean kosong. Tambahkan lagu dengan `/play <judul atau URL>`.",
      );
    }

    const lines: string[] = [];
    if (current) {
      lines.push(
        "**▶️ Sedang diputar**",
        `${trackLink(current)} — \`${current.duration}\` • <@${current.requestedById}>`,
      );
    } else if (snapshot) {
      lines.push(
        "**▶️ Sedang diputar**",
        "_Tidak ada. Bot pernah restart, jadi lagu berhenti._",
      );
    }

    if (tracks.length > 0) {
      if (lines.length > 0) lines.push("");
      lines.push(`**📋 Berikutnya (${tracks.length})**`);
      tracks.slice(0, 10).forEach((track, index) => {
        lines.push(
          `${index + 1}. ${trackLink(track)} — \`${track.duration}\` • <@${track.requestedById}>`,
        );
      });
      if (tracks.length > 10) {
        lines.push(`…dan **${tracks.length - 10}** lagu lainnya.`);
      }
    }

    if (snapshot) {
      lines.push("", "ℹ️ Antrean dipulihkan saat kamu menjalankan `/play` berikutnya.");
    }

    const embed = new EmbedBuilder()
      .setColor(colors.primary)
      .setTitle(
        snapshot
          ? `🎶 Antrean tersimpan di ${interaction.guild!.name}`
          : `🎶 Antrean di ${interaction.guild!.name}`,
      )
      .setDescription(truncate(lines.join("\n"), 4_000))
      .setFooter({
        text: snapshot
          ? "Antrean disimpan otomatis sampai 7 hari"
          : `Volume ${formatPercent(live!.volume)} • Status: ${live!.player.state.status}`,
      });

    await interaction.editReply({ embeds: [embed] });
  },
};

export const nowPlayingCommand: Command = {
  data: new SlashCommandBuilder()
    .setName("nowplaying")
    .setDescription("Lihat lagu yang sedang diputar"),
  async execute(interaction, manager) {
    await interaction.deferReply();

    const queue = manager.get(interaction.guildId!);
    const track = queue?.current;
    if (!queue || !track) {
      throw new UserError("Tidak ada lagu yang sedang diputar.");
    }

    const state = queue.player.state;
    const elapsedMs = "playbackDuration" in state ? state.playbackDuration : 0;
    const status = state.status;
    const statusLabel =
      status === "playing"
        ? "▶️ Diputar"
        : status === "paused" || status === "autopaused"
          ? "⏸️ Dijeda"
          : status === "buffering"
            ? "⏳ Buffering"
            : "⏹️ Berhenti";

    const elapsed = formatSeconds(elapsedMs / 1_000);
    const duration =
      track.duration === "LIVE" ? "LIVE" : `${elapsed} / ${track.duration}`;

    const embed = new EmbedBuilder()
      .setColor(colors.primary)
      .setAuthor({ name: "🎵 Sedang diputar" })
      .setTitle(truncate(track.title, 250))
      .setURL(track.url)
      .addFields(
        { name: "Durasi", value: duration, inline: true },
        { name: "Status", value: statusLabel, inline: true },
        { name: "Volume", value: formatPercent(queue.volume), inline: true },
        { name: "Diminta oleh", value: `<@${track.requestedById}>`, inline: true },
        { name: "Sisa antrean", value: `${queue.tracks.length} lagu`, inline: true },
      );

    if (track.thumbnail) embed.setThumbnail(track.thumbnail);

    await interaction.editReply({ embeds: [embed] });
  },
};

export const helpCommand: Command = {
  data: new SlashCommandBuilder()
    .setName("help")
    .setDescription("Cara memakai bot musik ini"),
  async execute(interaction) {
    const embed = new EmbedBuilder()
      .setColor(colors.primary)
      .setTitle("🎵 Panduan Bot Musik")
      .setDescription(
        [
          "**Pemutaran**",
          "`/play query:<judul atau URL> [next:true]` — putar lagu atau tambahkan ke antrean.",
          "",
          "**Kontrol**",
          "`/skip` — lewati lagu saat ini.",
          "`/pause` — jeda lagu.",
          "`/resume` — lanjutkan lagu.",
          "`/stop` — hentikan musik dan keluar dari voice.",
          "`/volume persen:<0-150>` — atur volume.",
          "",
          "**Informasi**",
          "`/queue` — lihat antrean.",
          "`/nowplaying` — lihat lagu yang sedang diputar.",
          "`/help` — tampilkan pesan ini.",
          "",
          "**Catatan**",
          "• Kamu harus berada di voice channel yang sama denganku untuk kontrol pemutaran.",
          "• Aku butuh izin **Connect**, **Speak**, **View Channel**, dan **Send Messages**.",
          "• Antrean disimpan otomatis sampai 7 hari dan dipulihkan saat `/play` berikutnya; lagu yang sedang diputar tidak dipulihkan.",
          "• Bot keluar sendiri setelah beberapa menit tanpa lagu.",
        ].join("\n"),
      )
      .setFooter({ text: "Dibuat dengan discord.js + @discordjs/voice" });

    await interaction.reply({ embeds: [embed] });
  },
};
