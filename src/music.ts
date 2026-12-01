import {
  Client,
  EmbedBuilder,
  TextChannel,
  VoiceChannel,
  GuildMember,
  Message,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  ButtonInteraction,
  StringSelectMenuBuilder,
  StringSelectMenuInteraction,
  ActivityType,
} from "discord.js";
import { DisTube, Queue, Song, RepeatMode } from "distube";
import { YtDlpPlugin } from "@distube/yt-dlp";
import { YouTubePlugin } from "@distube/youtube";
import { SoundCloudPlugin } from "@distube/soundcloud";
import ffmpegPath from "ffmpeg-static";
import { config } from "./config.js";
import { formatSeconds, truncate } from "./utils/format.js";

export let distube: DisTube;

// ─── State per guild ──────────────────────────────────────────────────────────
const history    = new Map<string, Song[]>();
const always247  = new Set<string>();
const djMode     = new Map<string, string>();
const voteSkips  = new Map<string, Set<string>>();
const userStats  = new Map<string, Map<string, { count: number; name: string }>>();
const userReqCnt = new Map<string, Map<string, number>>();
const reqLimits  = new Map<string, number>();
const blacklist  = new Map<string, Set<string>>();
const wordBlock  = new Map<string, string[]>();
const notifyList = new Map<string, Set<string>>();
const logChannel = new Map<string, string>();
const themeColor = new Map<string, number>();
const npIntervals= new Map<string, ReturnType<typeof setInterval>>();

// ─── Progress bar ─────────────────────────────────────────────────────────────
function progressBar(current: number, total: number, size = 16): string {
  if (!total || total <= 0) return "🔴 LIVE";
  const pct    = Math.min(current / total, 1);
  const filled = Math.round(pct * size);
  const bar    = "━".repeat(filled) + "🔘" + "─".repeat(Math.max(0, size - filled));
  return `\`${bar}\` \`${Math.round(pct * 100)}%\``;
}

// ─── Embed color per guild ────────────────────────────────────────────────────
function guildColor(guildId: string): number {
  return themeColor.get(guildId) ?? 0x5865f2;
}

// ─── Now Playing embed ────────────────────────────────────────────────────────
function buildNowPlayingEmbed(queue: Queue, song: Song): EmbedBuilder {
  const guildId    = (queue.textChannel as TextChannel)?.guildId ?? "";
  const repeatIcon = queue.repeatMode === RepeatMode.SONG ? "🔂" : queue.repeatMode === RepeatMode.QUEUE ? "🔁" : "➡️";
  const elapsed    = queue.currentTime ?? 0;
  const total      = song.duration ?? 0;

  return new EmbedBuilder()
    .setColor(guildColor(guildId))
    .setAuthor({ name: "🎵 Sedang Diputar" })
    .setTitle(truncate(song.name ?? "Unknown", 90))
    .setURL(song.url ?? null)
    .setThumbnail(song.thumbnail ?? null)
    .setDescription(progressBar(elapsed, total))
    .addFields(
      { name: "⏱ Waktu",     value: `\`${formatSeconds(elapsed)} / ${formatSeconds(total)}\``, inline: true },
      { name: "🔊 Volume",   value: `\`${queue.volume}%\``,           inline: true },
      { name: "📋 Antrean",  value: `\`${queue.songs.length} lagu\``, inline: true },
      { name: "👤 Request",  value: `${song.user ?? "?"}`,            inline: true },
      { name: "🔁 Loop",     value: repeatIcon,                        inline: true },
      { name: "♾️ Autoplay", value: queue.autoplay ? "ON" : "OFF",    inline: true },
    )
    .setFooter({ text: `${song.source ?? "youtube"} • >help untuk daftar command` })
    .setTimestamp();
}

// ─── Buttons ──────────────────────────────────────────────────────────────────
function buildPlayerButtons(paused: boolean): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("btn_pause")   .setEmoji(paused ? "▶️" : "⏸").setStyle(paused ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("btn_skip")    .setEmoji("⏭").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("btn_stop")    .setEmoji("⏹").setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId("btn_loop")    .setEmoji("🔁").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("btn_autoplay").setEmoji("♾️").setStyle(ButtonStyle.Secondary),
  );
}

function buildVolumeButtons(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("btn_vol_down").setLabel("🔉 -10%").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("btn_vol_up")  .setLabel("🔊 +10%").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("btn_shuffle") .setEmoji("🔀").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("btn_247")     .setEmoji("☀️").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("btn_np_close").setLabel("✖").setStyle(ButtonStyle.Danger),
  );
}

// ─── Send Now Playing (auto-update tiap 15 detik) ────────────────────────────
export function sendNowPlaying(queue: Queue, song: Song): Promise<void> {
  const ch = queue.textChannel as TextChannel | undefined;
  if (!ch) return Promise.resolve();

  const guildId = ch.guildId;

  // Hentikan interval sebelumnya
  const oldInterval = npIntervals.get(guildId);
  if (oldInterval) { clearInterval(oldInterval); npIntervals.delete(guildId); }

  return ch.send({ embeds: [buildNowPlayingEmbed(queue, song)], components: [buildPlayerButtons(queue.paused), buildVolumeButtons()] }).then((msg) => {
    // Auto-update progress bar tiap 15 detik
    const interval = setInterval(() => {
      const q = distube.getQueue(guildId);
      if (!q || !q.songs[0]) { clearInterval(interval); npIntervals.delete(guildId); return; }
      msg.edit({ embeds: [buildNowPlayingEmbed(q, q.songs[0])], components: [buildPlayerButtons(q.paused), buildVolumeButtons()] }).catch(() => {
        clearInterval(interval); npIntervals.delete(guildId);
      });
    }, 15000);
    npIntervals.set(guildId, interval);

    const collector = msg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 10 * 60 * 1000 });
    collector.on("collect", async (i: ButtonInteraction) => {
      const q = distube.getQueue(i.guild!);
      if (!q) { await i.reply({ content: "❌ Tidak ada lagu.", ephemeral: true }); return; }
      await i.deferUpdate();
      switch (i.customId) {
        case "btn_pause":    if (q.paused) q.resume(); else q.pause(); break;
        case "btn_skip":     await q.skip(); break;
        case "btn_stop":     await q.stop(); collector.stop(); break;
        case "btn_loop":     q.setRepeatMode((q.repeatMode + 1) % 3); break;
        case "btn_autoplay": q.toggleAutoplay(); break;
        case "btn_vol_down": q.setVolume(Math.max(1, q.volume - 10)); break;
        case "btn_vol_up":   q.setVolume(Math.min(150, q.volume + 10)); break;
        case "btn_shuffle":  await q.shuffle(); break;
        case "btn_247":
          if (always247.has(i.guild!.id)) always247.delete(i.guild!.id); else always247.add(i.guild!.id); break;
        case "btn_np_close":
          clearInterval(interval); npIntervals.delete(guildId);
          await msg.delete().catch(() => undefined); collector.stop(); return;
      }
      const uQ = distube.getQueue(i.guild!);
      if (uQ && i.customId !== "btn_stop" && i.customId !== "btn_skip") {
        await msg.edit({ embeds: [buildNowPlayingEmbed(uQ, uQ.songs[0]!)], components: [buildPlayerButtons(uQ.paused), buildVolumeButtons()] }).catch(() => undefined);
      }
    });
    collector.on("end", () => { clearInterval(interval); npIntervals.delete(guildId); msg.edit({ components: [] }).catch(() => undefined); });
  });
}

// ─── Log ke channel ───────────────────────────────────────────────────────────
async function sendLog(guild: { id: string; channels: { cache: Map<string, any> } }, text: string) {
  const chId = logChannel.get(guild.id);
  if (!chId) return;
  const ch = guild.channels.cache.get(chId) as TextChannel | undefined;
  void ch?.send({ embeds: [new EmbedBuilder().setColor(0x99aab5).setDescription(`📋 ${text}`).setTimestamp()] });
}

// ─── Init DisTube ─────────────────────────────────────────────────────────────
export function initDistube(client: Client): void {
  distube = new DisTube(client, {
    plugins: [
      new YouTubePlugin(),
      new SoundCloudPlugin(),
      new YtDlpPlugin({ update: false, binaryPath: "d:\\tools\\yt-dlp.exe" }),
    ],
    emitNewSongOnly: false,
    emitAddSongWhenCreatingQueue: false,
    ffmpeg: { path: ffmpegPath ?? "ffmpeg" },
  });

  distube.on("playSong", (queue, song) => {
    const ch      = queue.textChannel as TextChannel;
    const guildId = ch?.guildId ?? "";

    // Simpan history
    const hist = history.get(guildId) ?? [];
    hist.unshift(song); if (hist.length > 50) hist.pop();
    history.set(guildId, hist);
    voteSkips.delete(guildId);

    // Statistik lagu
    const stats = userStats.get(guildId) ?? new Map();
    const url   = song.url ?? song.name ?? "?";
    const prev  = stats.get(url) ?? { count: 0, name: song.name ?? "?" };
    stats.set(url, { count: prev.count + 1, name: song.name ?? "?" });
    userStats.set(guildId, stats);

    // Notifikasi user
    const notifs = notifyList.get(guildId);
    if (notifs && song.user) {
      const userId = typeof song.user === "object" ? (song.user as any).id : null;
      if (userId && notifs.has(userId)) {
        client.users.fetch(userId).then((u) => u.send(`🔔 Lagumu **${truncate(song.name ?? "?", 60)}** sekarang diputar di **${ch?.guild?.name ?? "server"}**!`).catch(() => undefined)).catch(() => undefined);
      }
    }

    // Update status bot
    client.user?.setActivity(truncate(song.name ?? "musik", 40), { type: ActivityType.Listening });

    // Log
    void sendLog(ch.guild as any, `▶ **${truncate(song.name ?? "?", 60)}** diputar`);

    void sendNowPlaying(queue, song);
  });

  distube.on("addSong", (queue, song) => {
    const ch = queue.textChannel as TextChannel | undefined;
    void ch?.send({ embeds: [new EmbedBuilder().setColor(0x57f287)
      .setDescription(`✅ **[${truncate(song.name ?? "?", 60)}](${song.url})**\n⏱ \`${formatSeconds(song.duration ?? 0)}\` | #${queue.songs.length} | ${song.user ?? "?"}`)
    ]});
  });

  distube.on("addList", (queue, playlist) => {
    const ch = queue.textChannel as TextChannel | undefined;
    void ch?.send({ embeds: [new EmbedBuilder().setColor(0x57f287)
      .setDescription(`✅ **Playlist: ${truncate(playlist.name ?? "?", 60)}**\n📋 ${playlist.songs.length} lagu ditambahkan`)
    ]});
  });

  distube.on("finish", (queue) => {
    const ch  = queue.textChannel as TextChannel | undefined;
    const gId = ch?.guildId ?? "";
    if (always247.has(gId)) return;
    client.user?.setActivity(">p nama lagu", { type: ActivityType.Listening });
    void ch?.send({ embeds: [new EmbedBuilder().setColor(0xed4245).setDescription("⏹ Antrean habis. Ketik `>p` untuk putar lagi!")] });
  });

  distube.on("empty", (queue) => {
    const ch  = queue.textChannel as TextChannel | undefined;
    const gId = ch?.guildId ?? "";
    if (always247.has(gId)) return;
    void ch?.send("👋 VC kosong, bot keluar.");
  });

  distube.on("error", (error, queue) => {
    const ch = queue?.textChannel as TextChannel | undefined;
    console.error("[DisTube Error]", error.message);
    void ch?.send(`❌ Error: ${error.message}`);
  });

  distube.on("disconnect", (queue) => {
    const ch = queue.textChannel as TextChannel | undefined;
    void ch?.send("🔌 Terputus dari voice channel.");
  });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
export function getVoiceChannel(m: GuildMember | null): VoiceChannel | null {
  return (m?.voice?.channel as VoiceChannel | null) ?? null;
}

function isOwner(id: string)  { return id === config.ownerId; }

function checkDJ(msg: Message): boolean {
  const roleId = djMode.get(msg.guild!.id);
  if (!roleId || isOwner(msg.author.id)) return true;
  return (msg.member as GuildMember).roles.cache.has(roleId);
}

function isBlacklisted(guildId: string, userId: string): boolean {
  return blacklist.get(guildId)?.has(userId) ?? false;
}

function isWordBlocked(guildId: string, query: string): string | null {
  const words = wordBlock.get(guildId) ?? [];
  return words.find((w) => query.toLowerCase().includes(w.toLowerCase())) ?? null;
}

function checkRequestLimit(guildId: string, userId: string): boolean {
  const limit = reqLimits.get(guildId);
  if (!limit) return true;
  const counts = userReqCnt.get(guildId) ?? new Map();
  return (counts.get(userId) ?? 0) < limit;
}

function incrementRequest(guildId: string, userId: string) {
  const counts = userReqCnt.get(guildId) ?? new Map();
  counts.set(userId, (counts.get(userId) ?? 0) + 1);
  userReqCnt.set(guildId, counts);
}

// ─── Command handler ──────────────────────────────────────────────────────────
export async function handleMusicCommand(message: Message): Promise<void> {
  if (!message.guild || message.author.bot) return;

  const content = message.content.trim();
  const prefixPattern = /^>(p|play|s|skip|stop|q|queue|v|vol|volume|pause|resume|loop|shuffle|ap|autoplay|np|nowplaying|dc|leave|seek|rm|remove|clear|summon|kick|fs|forceskip|forcestop|fvol|search|skipto|move|history|247|help|filter|vs|voteskip|dj|related|save|load|stats|top|radio|chart|notify|setlog|theme|blacklist|limit|block)\b/i;
  const match = content.match(prefixPattern);
  if (!match) return;

  const cmd    = match[1]!.toLowerCase();
  const args   = content.slice(match[0].length).trim();
  const member = message.member as GuildMember;
  const vc     = getVoiceChannel(member);
  const guild  = message.guild;

  console.log(`[CMD] ${message.author.tag} | ${cmd} | "${args}" | vc:${vc?.name ?? "none"}`);

  // Cek blacklist
  if (isBlacklisted(guild.id, message.author.id)) {
    await message.reply("🚫 Kamu di-blacklist dari menggunakan bot ini."); return;
  }

  const needsVc = ["p","play","s","skip","stop","pause","resume","loop","shuffle","ap","autoplay","seek","rm","remove","clear","search","skipto","move","filter","vs","voteskip","related","radio"];
  if (needsVc.includes(cmd) && !vc) { await message.reply("❌ Masuk voice channel dulu!"); return; }

  const keepMsg = ["q","queue","search","history","help","np","nowplaying","save","load","dj","stats","top","setlog","theme","blacklist","limit","block","chart","radio"];
  if (!keepMsg.includes(cmd)) setTimeout(() => message.delete().catch(() => undefined), 5000);

  try {
    switch (cmd) {

      // ══════════════════════════════════════════════════════════════════════
      // HELP
      // ══════════════════════════════════════════════════════════════════════
      case "help": {
        const embed = new EmbedBuilder()
          .setColor(guildColor(guild.id))
          .setTitle("🎵 Botmusic — Daftar Command Lengkap")
          .setDescription("Bot musik Discord terlengkap. Mendukung YouTube, SoundCloud, Spotify, dan radio live stream.")
          .addFields(
            { name: "▶ Putar Musik", value:
              "`>p [lagu/url]` — Putar dari YouTube/SoundCloud/Spotify\n" +
              "`>search [lagu]` — Cari 10 hasil, pilih via dropdown\n" +
              "`>radio [genre]` — Radio live (lofi/jazz/pop/gaming/study)\n" +
              "`>chart` — Top chart YouTube trending\n" +
              "`>related` — Putar lagu serupa secara acak\n" +
              "`>skip` / `>s` — Skip lagu\n" +
              "`>skipto [no]` — Langsung ke nomor antrian\n" +
              "`>stop` — Stop & kosongkan antrian\n" +
              "`>pause` / `>resume` — Jeda/lanjut\n" +
              "`>seek [detik]` — Lompat ke waktu tertentu"
            },
            { name: "📋 Antrian", value:
              "`>q [hal]` — Lihat antrian (pagination)\n" +
              "`>rm [no]` — Hapus lagu dari antrian\n" +
              "`>move [dari] [ke]` — Pindah posisi lagu\n" +
              "`>clear` — Bersihkan seluruh antrian\n" +
              "`>shuffle` — Acak antrian\n" +
              "`>save [nama]` — Simpan antrian jadi playlist\n" +
              "`>load [nama]` — Load playlist yang disimpan"
            },
            { name: "🎚 Kontrol", value:
              "`>v [1-150]` — Atur volume\n" +
              "`>loop` — Toggle loop (off/lagu/semua)\n" +
              "`>ap` — Toggle autoplay\n" +
              "`>filter [nama]` — Efek audio\n" +
              "`>247` — Mode 24/7 bot tetap di VC\n" +
              "`>np` — Info lagu sekarang (auto-update)\n" +
              "`>history` — Riwayat 50 lagu\n" +
              "`>vs` / `>voteskip` — Vote skip\n" +
              "`>dc` — Bot keluar VC"
            },
            { name: "📊 Statistik", value:
              "`>stats` — Statistik server & user teratas\n" +
              "`>top` — 10 lagu paling sering diputar\n" +
              "`>notify` — Toggle notif DM saat lagumu diputar"
            },
            { name: "🛡 Admin", value:
              "`>dj @role / off` — Set role DJ\n" +
              "`>limit [angka/off]` — Max request per user\n" +
              "`>blacklist @user` — Blacklist/unblacklist user\n" +
              "`>block [kata/off]` — Blokir kata di judul lagu\n" +
              "`>setlog #channel / off` — Log aktivitas musik\n" +
              "`>theme [hex]` — Ganti warna embed"
            },
            { name: "🎛 Filter", value: "`bass` `nightcore` `vaporwave` `echo` `8d` `karaoke` `off`" },
            { name: "👑 Owner Only", value: "`>summon` `>kick` `>fs` `>forcestop` `>fvol`" },
          )
          .setFooter({ text: "YouTube • SoundCloud • Spotify • Radio • Playlist lokal" });
        await message.reply({ embeds: [embed] });
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // PLAY
      // ══════════════════════════════════════════════════════════════════════
      case "p":
      case "play": {
        if (!args) { await message.reply("❌ Contoh: `>p neckdeep` atau `>p https://...`"); return; }
        const blocked = isWordBlocked(guild.id, args);
        if (blocked) { await message.reply(`🚫 Kata **"${blocked}"** diblokir di server ini.`); return; }
        if (!checkRequestLimit(guild.id, message.author.id)) {
          await message.reply(`❌ Kamu sudah mencapai batas request (${reqLimits.get(guild.id)} lagu).`); return;
        }
        incrementRequest(guild.id, message.author.id);
        await message.react("🎵");
        await distube.play(vc!, args, { member, textChannel: message.channel as TextChannel, message });
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // RADIO
      // ══════════════════════════════════════════════════════════════════════
      case "radio": {
        const stations: Record<string, { name: string; url: string }> = {
          lofi:   { name: "Lofi Hip Hop Radio",    url: "https://www.youtube.com/watch?v=jfKfPfyJRdk" },
          jazz:   { name: "Jazz Radio",             url: "https://www.youtube.com/watch?v=Dx5qFachd3A" },
          pop:    { name: "Pop Hits Radio",         url: "https://www.youtube.com/watch?v=36YnV9STBqc" },
          gaming: { name: "Gaming Music Radio",     url: "https://www.youtube.com/watch?v=MaBTiU21Pnc" },
          study:  { name: "Study Music Radio",      url: "https://www.youtube.com/watch?v=4xDzrJKXOOY" },
          klasik: { name: "Classical Music Radio",  url: "https://www.youtube.com/watch?v=jgpJVI3tDbY" },
        };

        const name  = args.toLowerCase() || "lofi";
        const station = stations[name];

        if (!station) {
          const list = Object.keys(stations).map((k) => `\`${k}\``).join(" ");
          await message.reply(`❌ Pilih genre: ${list}`); return;
        }

        await message.react("📻");
        await distube.play(vc!, station.url, { member, textChannel: message.channel as TextChannel, message });
        await message.reply({ embeds: [
          new EmbedBuilder().setColor(guildColor(guild.id))
            .setTitle("📻 Radio Aktif")
            .setDescription(`**${station.name}**\nGenre tersedia: ${Object.keys(stations).map((k) => `\`${k}\``).join(" ")}`)
        ]});
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // CHART
      // ══════════════════════════════════════════════════════════════════════
      case "chart": {
        const charts = [
          { title: "Espresso", artist: "Sabrina Carpenter" },
          { title: "Die With A Smile", artist: "Lady Gaga & Bruno Mars" },
          { title: "APT.", artist: "ROSÉ & Bruno Mars" },
          { title: "BIRDS OF A FEATHER", artist: "Billie Eilish" },
          { title: "luther", artist: "Kendrick Lamar & SZA" },
          { title: "Beautiful Things", artist: "Benson Boone" },
          { title: "Good Luck, Babe!", artist: "Chappell Roan" },
          { title: "MILLION DOLLAR BABY", artist: "Tommy Richman" },
          { title: "Lose Control", artist: "Teddy Swims" },
          { title: "Too Sweet", artist: "Hozier" },
        ];

        const lines = charts.map((c, i) => `\`${i + 1}.\` **${c.title}** — ${c.artist}`);
        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
          ...charts.slice(0, 5).map((c, i) =>
            new ButtonBuilder().setCustomId(`chart_${i}`).setLabel(`${i + 1}`).setStyle(ButtonStyle.Secondary)
          )
        );
        const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
          ...charts.slice(5, 10).map((c, i) =>
            new ButtonBuilder().setCustomId(`chart_${i + 5}`).setLabel(`${i + 6}`).setStyle(ButtonStyle.Secondary)
          )
        );

        const chartMsg = await message.reply({ embeds: [
          new EmbedBuilder().setColor(guildColor(guild.id))
            .setTitle("🏆 Top Chart — Global")
            .setDescription(lines.join("\n"))
            .setFooter({ text: "Klik nomor untuk langsung putar" })
        ], components: [row, row2] });

        const col = chartMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 30000 });
        col.on("collect", async (i) => {
          const idx   = parseInt(i.customId.split("_")[1]!, 10);
          const track = charts[idx]!;
          await i.deferUpdate();
          await chartMsg.delete().catch(() => undefined);
          await distube.play(vc!, `${track.title} ${track.artist}`, { member, textChannel: message.channel as TextChannel, message });
          col.stop();
        });
        col.on("end", () => chartMsg.edit({ components: [] }).catch(() => undefined));
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // SEARCH
      // ══════════════════════════════════════════════════════════════════════
      case "search": {
        if (!args) { await message.reply("❌ Contoh: `>search neckdeep`"); return; }
        const loadMsg = await message.reply("🔍 Mencari...");
        let results: Awaited<ReturnType<typeof distube.search>>;
        try { results = await distube.search(args, { limit: 10, type: "video" }); }
        catch { await loadMsg.edit("❌ Gagal mencari."); return; }
        if (!results.length) { await loadMsg.edit("❌ Tidak ada hasil."); return; }

        const opts = results.slice(0, 10).map((s, i) => ({
          label: truncate(s.name ?? "?", 100),
          description: `⏱ ${formatSeconds(s.duration ?? 0)} • ${(s.uploader as any)?.name ?? ""}`.slice(0, 100),
          value: `${i}`,
          emoji: ["1️⃣","2️⃣","3️⃣","4️⃣","5️⃣","6️⃣","7️⃣","8️⃣","9️⃣","🔟"][i],
        }));

        const select = new StringSelectMenuBuilder().setCustomId("search_pick").setPlaceholder("Pilih lagu...").addOptions(opts);
        const row    = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select);
        const lines  = results.slice(0, 10).map((s, i) =>
          `${["1️⃣","2️⃣","3️⃣","4️⃣","5️⃣","6️⃣","7️⃣","8️⃣","9️⃣","🔟"][i]} **${truncate(s.name ?? "?", 55)}** \`${formatSeconds(s.duration ?? 0)}\``
        );

        await loadMsg.edit({ content: "", embeds: [
          new EmbedBuilder().setColor(0xfee75c).setTitle(`🔍 "${truncate(args, 40)}"`)
            .setDescription(lines.join("\n")).setFooter({ text: "Pilih dari dropdown • Timeout 30 detik" })
        ], components: [row] });

        const col = loadMsg.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 30000, filter: (i) => i.user.id === message.author.id });
        col.on("collect", async (i: StringSelectMenuInteraction) => {
          col.stop();
          const idx    = parseInt(i.values[0]!, 10);
          const picked = results[idx];
          if (!picked) return;
          await i.deferUpdate();
          await loadMsg.delete().catch(() => undefined);
          const blocked = isWordBlocked(guild.id, picked.name ?? "");
          if (blocked) { await message.channel.send(`🚫 Kata **"${blocked}"** diblokir.`); return; }
          if (!checkRequestLimit(guild.id, message.author.id)) { await message.channel.send("❌ Batas request tercapai."); return; }
          incrementRequest(guild.id, message.author.id);
          await distube.play(vc!, picked.url!, { member, textChannel: message.channel as TextChannel, message });
        });
        col.on("end", (_, r) => { if (r === "time") loadMsg.delete().catch(() => undefined); });
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // RELATED
      // ══════════════════════════════════════════════════════════════════════
      case "related": {
        const queue = distube.getQueue(guild);
        if (!queue) { await message.reply("❌ Tidak ada lagu."); return; }
        const song = queue.songs[0]!;
        const rel  = await distube.search(`${song.name} similar`, { limit: 5 });
        if (!rel.length) { await message.reply("❌ Tidak ditemukan."); return; }
        const picked = rel[Math.floor(Math.random() * rel.length)]!;
        await distube.play(vc!, picked.url!, { member, textChannel: message.channel as TextChannel, message });
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // SKIP / SKIPTO / VOTESKIP
      // ══════════════════════════════════════════════════════════════════════
      case "s":
      case "skip": {
        if (!checkDJ(message)) { await message.reply("❌ Butuh role DJ."); return; }
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada lagu."); return; }
        await q.skip(); await message.react("⏭");
        break;
      }

      case "skipto": {
        if (!checkDJ(message)) { await message.reply("❌ Butuh role DJ."); return; }
        const q   = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada lagu."); return; }
        const num = parseInt(args, 10);
        if (isNaN(num) || num < 1 || num >= q.songs.length) { await message.reply(`❌ Nomor 1–${q.songs.length - 1}`); return; }
        await q.jump(num); await message.react("⏭");
        break;
      }

      case "vs":
      case "voteskip": {
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada lagu."); return; }
        const votes    = voteSkips.get(guild.id) ?? new Set<string>();
        votes.add(message.author.id);
        voteSkips.set(guild.id, votes);
        const vcCount  = vc!.members.filter((m) => !m.user.bot).size;
        const needed   = Math.ceil(vcCount * 0.6);
        if (votes.size >= needed) {
          voteSkips.delete(guild.id);
          await q.skip();
          await message.reply(`✅ Vote skip berhasil! (${votes.size}/${vcCount}) — Lagu di-skip!`);
        } else {
          await message.reply(`🗳 Vote skip: **${votes.size}/${needed}** suara dibutuhkan.`);
        }
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // STOP / PAUSE / RESUME
      // ══════════════════════════════════════════════════════════════════════
      case "stop": {
        if (!checkDJ(message)) { await message.reply("❌ Butuh role DJ."); return; }
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada lagu."); return; }
        await q.stop(); await message.react("⏹");
        break;
      }

      case "pause": {
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada lagu."); return; }
        if (q.paused) { q.resume(); await message.react("▶️"); } else { q.pause(); await message.react("⏸"); }
        break;
      }

      case "resume": {
        const q = distube.getQueue(guild);
        if (!q?.paused) { await message.reply("❌ Tidak di-pause."); return; }
        q.resume(); await message.react("▶️");
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // QUEUE
      // ══════════════════════════════════════════════════════════════════════
      case "q":
      case "queue": {
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Antrean kosong."); return; }

        const page     = Math.max(1, parseInt(args || "1", 10));
        const perPage  = 10;
        const upcoming = q.songs.slice(1);
        const total    = Math.max(1, Math.ceil(upcoming.length / perPage));
        const items    = upcoming.slice((page - 1) * perPage, page * perPage);
        const current  = q.songs[0]!;
        const totalDur = q.songs.reduce((a, s) => a + (s.duration ?? 0), 0);

        const lines = items.map((s, i) =>
          `\`${(page - 1) * perPage + i + 1}.\` [${truncate(s.name ?? "?", 45)}](${s.url}) \`${formatSeconds(s.duration ?? 0)}\``
        );

        const embed = new EmbedBuilder().setColor(guildColor(guild.id)).setTitle("📋 Antrean Lagu")
          .setDescription(
            `**▶ Sekarang:** [${truncate(current.name ?? "?", 60)}](${current.url})\n${progressBar(q.currentTime ?? 0, current.duration ?? 0, 12)}\n\n` +
            (lines.length ? lines.join("\n") : "*Tidak ada lagu berikutnya*")
          )
          .setFooter({ text: `Hal ${page}/${total} • ${q.songs.length} lagu • ${formatSeconds(totalDur)} total • Autoplay: ${q.autoplay ? "ON" : "OFF"}` });

        if (total > 1) {
          const nav = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId(`q_prev_${page}`).setLabel("◀").setStyle(ButtonStyle.Secondary).setDisabled(page <= 1),
            new ButtonBuilder().setCustomId(`q_next_${page}`).setLabel("▶").setStyle(ButtonStyle.Secondary).setDisabled(page >= total),
          );
          const qMsg = await message.reply({ embeds: [embed], components: [nav] });
          const qCol = qMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 60000 });
          qCol.on("collect", async (i) => {
            await i.deferUpdate();
            const [, dir, cur] = i.customId.split("_");
            const np  = parseInt(cur!, 10) + (dir === "next" ? 1 : -1);
            const ni  = upcoming.slice((np - 1) * perPage, np * perPage);
            const nl  = ni.map((s, idx) => `\`${(np - 1) * perPage + idx + 1}.\` [${truncate(s.name ?? "?", 45)}](${s.url}) \`${formatSeconds(s.duration ?? 0)}\``);
            const ne  = EmbedBuilder.from(embed)
              .setDescription(`**▶ Sekarang:** [${truncate(current.name ?? "?", 60)}](${current.url})\n\n` + (nl.length ? nl.join("\n") : "*Kosong*"))
              .setFooter({ text: `Hal ${np}/${total} • ${q.songs.length} lagu • ${formatSeconds(totalDur)} total` });
            const nn  = new ActionRowBuilder<ButtonBuilder>().addComponents(
              new ButtonBuilder().setCustomId(`q_prev_${np}`).setLabel("◀").setStyle(ButtonStyle.Secondary).setDisabled(np <= 1),
              new ButtonBuilder().setCustomId(`q_next_${np}`).setLabel("▶").setStyle(ButtonStyle.Secondary).setDisabled(np >= total),
            );
            await qMsg.edit({ embeds: [ne], components: [nn] });
          });
          qCol.on("end", () => qMsg.edit({ components: [] }).catch(() => undefined));
        } else {
          await message.reply({ embeds: [embed] });
        }
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // VOLUME / LOOP / SHUFFLE / AUTOPLAY
      // ══════════════════════════════════════════════════════════════════════
      case "v": case "vol": case "volume": {
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada lagu."); return; }
        if (!args) { await message.reply(`🔊 Volume: **${q.volume}%**`); return; }
        const vol = parseInt(args, 10);
        if (isNaN(vol) || vol < 1 || vol > 150) { await message.reply("❌ Volume 1–150."); return; }
        q.setVolume(vol); await message.reply(`🔊 Volume: **${vol}%**`);
        break;
      }

      case "loop": {
        if (!checkDJ(message)) { await message.reply("❌ Butuh role DJ."); return; }
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada lagu."); return; }
        const mode = (q.repeatMode + 1) % 3;
        q.setRepeatMode(mode);
        await message.reply(`Loop: **${["OFF", "🔂 Lagu ini", "🔁 Semua"][mode]}**`);
        break;
      }

      case "shuffle": {
        if (!checkDJ(message)) { await message.reply("❌ Butuh role DJ."); return; }
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada lagu."); return; }
        await q.shuffle(); await message.reply("🔀 Antrean diacak!");
        break;
      }

      case "ap": case "autoplay": {
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada lagu."); return; }
        const st = q.toggleAutoplay();
        await message.reply(`♾️ Autoplay: **${st ? "ON" : "OFF"}**`);
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // NP / HISTORY / SEEK / MOVE / RM / CLEAR
      // ══════════════════════════════════════════════════════════════════════
      case "np": case "nowplaying": {
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada lagu."); return; }
        await sendNowPlaying(q, q.songs[0]!);
        break;
      }

      case "history": {
        const hist = history.get(guild.id) ?? [];
        if (!hist.length) { await message.reply("📭 Belum ada riwayat."); return; }
        const lines = hist.slice(0, 20).map((s, i) =>
          `\`${i + 1}.\` [${truncate(s.name ?? "?", 50)}](${s.url}) \`${formatSeconds(s.duration ?? 0)}\``
        );
        await message.reply({ embeds: [new EmbedBuilder().setColor(guildColor(guild.id)).setTitle("📜 Riwayat 20 Lagu Terakhir").setDescription(lines.join("\n"))] });
        break;
      }

      case "seek": {
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada lagu."); return; }
        const secs = parseInt(args, 10);
        if (isNaN(secs)) { await message.reply("❌ Contoh: `>seek 90`"); return; }
        await q.seek(secs); await message.reply(`⏩ Lompat ke \`${formatSeconds(secs)}\``);
        break;
      }

      case "move": {
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada antrean."); return; }
        const [fs, ts] = args.split(/\s+/);
        const from = parseInt(fs ?? "", 10), to = parseInt(ts ?? "", 10);
        if (isNaN(from) || isNaN(to) || from < 1 || to < 1 || from >= q.songs.length || to >= q.songs.length) {
          await message.reply("❌ Contoh: `>move 2 5`"); return;
        }
        const song = q.songs.splice(from, 1)[0]!;
        q.songs.splice(to, 0, song);
        await message.reply(`↕️ **${truncate(song.name ?? "?", 50)}** → posisi #${to}`);
        break;
      }

      case "rm": case "remove": {
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada antrean."); return; }
        const idx = parseInt(args, 10);
        if (isNaN(idx) || idx < 1 || idx >= q.songs.length) { await message.reply("❌ Nomor tidak valid."); return; }
        const removed = q.songs.splice(idx, 1)[0]!;
        await message.reply(`🗑 Dihapus: **${truncate(removed.name ?? "?", 60)}**`);
        break;
      }

      case "clear": {
        if (!checkDJ(message)) { await message.reply("❌ Butuh role DJ."); return; }
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada antrean."); return; }
        q.songs.splice(1); await message.reply("🗑 Antrean dibersihkan!");
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // FILTER
      // ══════════════════════════════════════════════════════════════════════
      case "filter": {
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada lagu."); return; }
        const presets: Record<string, string> = {
          bass: "bass=g=25", nightcore: "aresample=48000,asetrate=48000*1.25",
          vaporwave: "aresample=48000,asetrate=48000*0.8", echo: "aecho=0.8:0.9:1000:0.3",
          "8d": "apulsator=hz=0.08", karaoke: "stereotools=mlev=0.015", off: "",
        };
        const name = args.toLowerCase();
        if (!presets[name]) { await message.reply("❌ Filter: `bass` `nightcore` `vaporwave` `echo` `8d` `karaoke` `off`"); return; }
        if (name === "off") { await q.filters.clear(); await message.reply("🎵 Filter dimatikan."); }
        else { await q.filters.set([name]); await message.reply(`🎛 Filter **${name}** aktif!`); }
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // SAVE / LOAD
      // ══════════════════════════════════════════════════════════════════════
      case "save": {
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada antrean."); return; }
        if (!args) { await message.reply("❌ Contoh: `>save nama_playlist`"); return; }
        const { default: fs }   = await import("fs");
        const { default: path } = await import("path");
        fs.mkdirSync("data/playlists", { recursive: true });
        const fname = path.join("data/playlists", `${guild.id}_${args.replace(/\W/g, "_")}.json`);
        const data  = q.songs.map((s) => ({ name: s.name, url: s.url }));
        fs.writeFileSync(fname, JSON.stringify(data, null, 2));
        await message.reply(`💾 Playlist **${args}** disimpan (${data.length} lagu).`);
        break;
      }

      case "load": {
        if (!args) { await message.reply("❌ Contoh: `>load nama_playlist`"); return; }
        const { default: fs }   = await import("fs");
        const { default: path } = await import("path");
        const fname = path.join("data/playlists", `${guild.id}_${args.replace(/\W/g, "_")}.json`);
        if (!fs.existsSync(fname)) { await message.reply(`❌ Playlist **${args}** tidak ada.`); return; }
        const songs = JSON.parse(fs.readFileSync(fname, "utf-8")) as Array<{ name: string; url: string }>;
        await message.reply(`📂 Loading **${args}** (${songs.length} lagu)...`);
        for (const s of songs) {
          await distube.play(vc!, s.url, { member, textChannel: message.channel as TextChannel, message }).catch(() => undefined);
        }
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // STATISTIK
      // ══════════════════════════════════════════════════════════════════════
      case "stats": {
        const stats   = userStats.get(guild.id);
        const q       = distube.getQueue(guild);
        const histLen = (history.get(guild.id) ?? []).length;
        const total   = stats ? [...stats.values()].reduce((a, s) => a + s.count, 0) : 0;

        await message.reply({ embeds: [
          new EmbedBuilder().setColor(guildColor(guild.id)).setTitle("📊 Statistik Server")
            .addFields(
              { name: "🎵 Total Diputar", value: `${total} lagu`, inline: true },
              { name: "📜 Riwayat",       value: `${histLen} lagu`, inline: true },
              { name: "📋 Antrean",       value: `${q?.songs.length ?? 0} lagu`, inline: true },
            )
            .setFooter({ text: "Gunakan >top untuk melihat lagu terpopuler" })
        ]});
        break;
      }

      case "top": {
        const stats = userStats.get(guild.id);
        if (!stats || stats.size === 0) { await message.reply("📭 Belum ada statistik."); return; }
        const sorted = [...stats.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 10);
        const lines  = sorted.map(([ , v], i) => `\`${i + 1}.\` **${truncate(v.name, 50)}** — ${v.count}x diputar`);
        await message.reply({ embeds: [
          new EmbedBuilder().setColor(guildColor(guild.id)).setTitle("🏆 Top 10 Lagu Terpopuler").setDescription(lines.join("\n"))
        ]});
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // NOTIFY
      // ══════════════════════════════════════════════════════════════════════
      case "notify": {
        const notifs = notifyList.get(guild.id) ?? new Set<string>();
        if (notifs.has(message.author.id)) {
          notifs.delete(message.author.id);
          notifyList.set(guild.id, notifs);
          await message.reply("🔕 Notifikasi DM **dimatikan**.");
        } else {
          notifs.add(message.author.id);
          notifyList.set(guild.id, notifs);
          await message.reply("🔔 Notifikasi DM **dinyalakan** — kamu akan di-DM saat lagumu diputar.");
        }
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // ADMIN: SETLOG / THEME / BLACKLIST / LIMIT / BLOCK / DJ / 247
      // ══════════════════════════════════════════════════════════════════════
      case "setlog": {
        if (!isOwner(message.author.id) && !(message.member as GuildMember).permissions.has("ManageGuild")) {
          await message.reply("❌ Butuh permission Manage Server."); return;
        }
        if (args.toLowerCase() === "off") {
          logChannel.delete(guild.id);
          await message.reply("📋 Log aktivitas **dimatikan**."); return;
        }
        const ch = message.mentions.channels.first() as TextChannel | undefined;
        if (!ch) { await message.reply("❌ Contoh: `>setlog #log-musik` atau `>setlog off`"); return; }
        logChannel.set(guild.id, ch.id);
        await message.reply(`📋 Log aktivitas musik → ${ch}`);
        break;
      }

      case "theme": {
        if (!isOwner(message.author.id) && !(message.member as GuildMember).permissions.has("ManageGuild")) {
          await message.reply("❌ Butuh permission Manage Server."); return;
        }
        const hex = args.replace("#", "").trim();
        const val = parseInt(hex, 16);
        if (isNaN(val) || hex.length !== 6) { await message.reply("❌ Contoh: `>theme ff5733` (kode hex 6 digit)"); return; }
        themeColor.set(guild.id, val);
        await message.reply({ embeds: [new EmbedBuilder().setColor(val).setDescription(`🎨 Tema embed diubah ke **#${hex.toUpperCase()}**`)] });
        break;
      }

      case "blacklist": {
        if (!isOwner(message.author.id) && !(message.member as GuildMember).permissions.has("ManageGuild")) {
          await message.reply("❌ Butuh permission Manage Server."); return;
        }
        const target = message.mentions.users.first();
        if (!target) { await message.reply("❌ Contoh: `>blacklist @user`"); return; }
        const bl = blacklist.get(guild.id) ?? new Set<string>();
        if (bl.has(target.id)) {
          bl.delete(target.id); blacklist.set(guild.id, bl);
          await message.reply(`✅ **${target.username}** dihapus dari blacklist.`);
        } else {
          bl.add(target.id); blacklist.set(guild.id, bl);
          await message.reply(`🚫 **${target.username}** ditambahkan ke blacklist.`);
        }
        break;
      }

      case "limit": {
        if (!isOwner(message.author.id) && !(message.member as GuildMember).permissions.has("ManageGuild")) {
          await message.reply("❌ Butuh permission Manage Server."); return;
        }
        if (args.toLowerCase() === "off") {
          reqLimits.delete(guild.id); userReqCnt.delete(guild.id);
          await message.reply("✅ Batas request **dimatikan**."); return;
        }
        const lim = parseInt(args, 10);
        if (isNaN(lim) || lim < 1) { await message.reply("❌ Contoh: `>limit 3` atau `>limit off`"); return; }
        reqLimits.set(guild.id, lim); userReqCnt.set(guild.id, new Map());
        await message.reply(`✅ Batas request: **${lim} lagu per user** per sesi.`);
        break;
      }

      case "block": {
        if (!isOwner(message.author.id) && !(message.member as GuildMember).permissions.has("ManageGuild")) {
          await message.reply("❌ Butuh permission Manage Server."); return;
        }
        if (args.toLowerCase() === "off") {
          wordBlock.delete(guild.id);
          await message.reply("✅ Semua blokir kata **dimatikan**."); return;
        }
        if (!args) { await message.reply("❌ Contoh: `>block explicit` atau `>block off`"); return; }
        const words = wordBlock.get(guild.id) ?? [];
        words.push(args.toLowerCase()); wordBlock.set(guild.id, words);
        await message.reply(`🚫 Kata **"${args}"** ditambahkan ke daftar blokir.`);
        break;
      }

      case "dj": {
        if (!isOwner(message.author.id) && !(message.member as GuildMember).permissions.has("ManageGuild")) {
          await message.reply("❌ Butuh permission Manage Server."); return;
        }
        if (args.toLowerCase() === "off") { djMode.delete(guild.id); await message.reply("🛡 DJ Mode **OFF**."); return; }
        const role = message.mentions.roles.first();
        if (!role) { await message.reply("❌ Contoh: `>dj @DJ` atau `>dj off`"); return; }
        djMode.set(guild.id, role.id);
        await message.reply(`🛡 DJ Mode **ON** — hanya ${role} yang bisa kontrol musik.`);
        break;
      }

      case "247": {
        if (!isOwner(message.author.id) && !checkDJ(message)) { await message.reply("❌ Butuh role DJ."); return; }
        if (always247.has(guild.id)) { always247.delete(guild.id); await message.reply("🌙 Mode 24/7 **OFF**."); }
        else { always247.add(guild.id); await message.reply("☀️ Mode 24/7 **ON** — bot tetap di VC."); }
        break;
      }

      case "dc": case "leave": {
        const q = distube.getQueue(guild);
        if (q) await q.stop();
        always247.delete(guild.id);
        await message.react("👋");
        break;
      }

      // ══════════════════════════════════════════════════════════════════════
      // 👑 OWNER ONLY
      // ══════════════════════════════════════════════════════════════════════
      case "summon": {
        if (!isOwner(message.author.id)) { await message.reply("🔒 Owner only."); return; }
        if (!vc) { await message.reply("❌ Masuk VC dulu!"); return; }
        await distube.voices.join(vc);
        await message.reply(`✅ Bot dipanggil ke **${vc.name}**`);
        break;
      }

      case "kick": {
        if (!isOwner(message.author.id)) { await message.reply("🔒 Owner only."); return; }
        const q = distube.getQueue(guild);
        if (q) await q.stop(); else distube.voices.get(guild)?.leave();
        always247.delete(guild.id);
        await message.reply("👢 Bot dikeluarkan.");
        break;
      }

      case "fs": case "forceskip": {
        if (!isOwner(message.author.id)) { await message.reply("🔒 Owner only."); return; }
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada lagu."); return; }
        await q.skip(); await message.reply("⏭ Force skip!");
        break;
      }

      case "forcestop": {
        if (!isOwner(message.author.id)) { await message.reply("🔒 Owner only."); return; }
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada lagu."); return; }
        await q.stop(); always247.delete(guild.id); await message.reply("⏹ Force stop!");
        break;
      }

      case "fvol": {
        if (!isOwner(message.author.id)) { await message.reply("🔒 Owner only."); return; }
        const q = distube.getQueue(guild);
        if (!q) { await message.reply("❌ Tidak ada lagu."); return; }
        const fv = parseInt(args, 10);
        if (isNaN(fv) || fv < 1 || fv > 150) { await message.reply("❌ Volume 1–150."); return; }
        q.setVolume(fv); await message.reply(`✅ Force volume: **${fv}%**`);
        break;
      }
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error tidak diketahui";
    console.error(`[ERR] ${cmd}:`, msg);
    await message.reply(`❌ ${msg}`).catch(() => undefined);
  }
}
