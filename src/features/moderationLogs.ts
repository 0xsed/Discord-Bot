
import {
  Client,
  Events,
  AuditLogEvent,
  EmbedBuilder,
  Guild,
  GuildMember,
} from "discord.js";

// ==========================================
// CONFIGURATION
// ==========================================

const MOD_LOG_CHANNEL_ID = "1579150120451178627";

// ==========================================
// LOG SENDER
// ==========================================

async function sendModLog(
  guild: Guild,
  embed: EmbedBuilder,
) {
  try {
    const channel = await guild.channels.fetch(
      MOD_LOG_CHANNEL_ID,
    );

    if (!channel || !channel.isSendable()) {
      console.error("[MOD LOGS] Log channel unavailable.");
      return;
    }

    await channel.send({ embeds: [embed] });
  } catch (error) {
    console.error("[MOD LOGS] Failed to send log:", error);
  }
}

// ==========================================
// AUDIT LOG LOOKUP
// ==========================================

async function getModerator(
  guild: Guild,
  type: AuditLogEvent,
  targetId: string,
) {
  try {
    const logs = await guild.fetchAuditLogs({
      type,
      limit: 6,
    });

    const entry = logs.entries.find((item) => {
  const target = item.target;

  return (
    target !== null &&
    "id" in target &&
    target.id === targetId &&
    Date.now() - item.createdTimestamp < 15000
  );
});

    if (!entry) return null;

    return {
      moderator: entry.executor?.tag ?? "Unknown",
      moderatorId: entry.executor?.id ?? "Unknown",
      reason: entry.reason ?? "No reason provided",
    };
  } catch (error) {
    console.error("[MOD LOGS] Audit log lookup failed:", error);
    return null;
  }
}

// ==========================================
// REGISTER MODERATION LOG EVENTS
// ==========================================

export function registerModerationLogs(client: Client) {

  // ========================================
  // MESSAGE DELETED
  // ========================================

  client.on(Events.MessageDelete, async (message) => {
    if (!message.guild) return;

    const content =
      message.content?.slice(0, 1000) ||
      "[Content unavailable - message was not cached]";

    const attachments = message.attachments
      ? [...message.attachments.values()]
          .map((file) => file.url)
          .join("\n")
          .slice(0, 1000)
      : "";

    const embed = new EmbedBuilder()
      .setColor(0xe74c3c)
      .setTitle("Message Deleted")
      .addFields(
        {
          name: "Author",
          value: message.author?.tag ?? "Unknown",
          inline: true,
        },
        {
          name: "User ID",
          value: message.author?.id ?? "Unknown",
          inline: true,
        },
        {
          name: "Channel",
          value: `<#${message.channelId}>`,
          inline: true,
        },
        {
          name: "Deleted Message",
          value: content,
        },
        ...(attachments
          ? [{ name: "Attachments", value: attachments }]
          : []),
      )
      .setTimestamp();

    await sendModLog(message.guild, embed);
  });

  // ========================================
  // MESSAGE EDITED
  // ========================================

  client.on(
    Events.MessageUpdate,
    async (oldMessage, newMessage) => {
      if (!newMessage.guild) return;
      if (oldMessage.partial || newMessage.partial) return;
      if (newMessage.author?.bot) return;

      if (oldMessage.content === newMessage.content) return;

      const embed = new EmbedBuilder()
        .setColor(0xf1c40f)
        .setTitle("Message Edited")
        .addFields(
          {
            name: "Author",
            value: newMessage.author?.tag ?? "Unknown",
            inline: true,
          },
          {
            name: "User ID",
            value: newMessage.author?.id ?? "Unknown",
            inline: true,
          },
          {
            name: "Channel",
            value: `<#${newMessage.channelId}>`,
            inline: true,
          },
          {
            name: "Original Message",
            value: oldMessage.content.slice(0, 1000) || "[Empty]",
          },
          {
            name: "Updated Message",
            value: newMessage.content.slice(0, 1000) || "[Empty]",
          },
        )
        .setTimestamp();

      await sendModLog(newMessage.guild, embed);
    },
  );

  // ========================================
  // MEMBER JOINED
  // ========================================

  client.on(Events.GuildMemberAdd, async (member) => {
    const embed = new EmbedBuilder()
      .setColor(0x2ecc71)
      .setTitle("Member Joined")
      .addFields(
        {
          name: "Member",
          value: `${member.user.tag}`,
          inline: true,
        },
        {
          name: "User ID",
          value: member.id,
          inline: true,
        },
        {
          name: "Account Created",
          value: `<t:${Math.floor(
            member.user.createdTimestamp / 1000,
          )}:F>`,
        },
      )
      .setThumbnail(member.user.displayAvatarURL())
      .setTimestamp();

    await sendModLog(member.guild, embed);
  });

  // ========================================
  // MEMBER LEFT OR KICKED
  // ========================================

  client.on(Events.GuildMemberRemove, async (member) => {
    const kick = await getModerator(
      member.guild,
      AuditLogEvent.MemberKick,
      member.id,
    );

    const wasKicked = Boolean(kick);

    const embed = new EmbedBuilder()
      .setColor(wasKicked ? 0xe74c3c : 0x95a5a6)
      .setTitle(wasKicked ? "Member Kicked" : "Member Left")
      .addFields(
        {
          name: "Member",
          value: member.user.tag,
          inline: true,
        },
        {
          name: "User ID",
          value: member.id,
          inline: true,
        },
        ...(kick
          ? [
              {
                name: "Moderator",
                value: `${kick.moderator}\n${kick.moderatorId}`,
              },
              {
                name: "Reason",
                value: kick.reason,
              },
            ]
          : []),
      )
      .setTimestamp();

    await sendModLog(member.guild, embed);
  });

  // ========================================
  // MEMBER ROLE CHANGES / TIMEOUT
  // ========================================

  client.on(
    Events.GuildMemberUpdate,
    async (oldMember, newMember) => {

      // Role changes.
      const addedRoles = newMember.roles.cache.filter(
        (role) => !oldMember.roles.cache.has(role.id),
      );

      const removedRoles = oldMember.roles.cache.filter(
        (role) => !newMember.roles.cache.has(role.id),
      );

      if (addedRoles.size > 0 || removedRoles.size > 0) {
        const audit = await getModerator(
          newMember.guild,
          AuditLogEvent.MemberRoleUpdate,
          newMember.id,
        );

        const embed = new EmbedBuilder()
          .setColor(0x3498db)
          .setTitle("Member Roles Updated")
          .addFields(
            {
              name: "Member",
              value: newMember.user.tag,
              inline: true,
            },
            {
              name: "User ID",
              value: newMember.id,
              inline: true,
            },
            {
              name: "Roles Added",
              value:
                addedRoles.map((role) => role.name).join(", ") ||
                "None",
            },
            {
              name: "Roles Removed",
              value:
                removedRoles.map((role) => role.name).join(", ") ||
                "None",
            },
            ...(audit
              ? [
                  {
                    name: "Moderator",
                    value: `${audit.moderator} (${audit.moderatorId})`,
                  },
                  {
                    name: "Reason",
                    value: audit.reason,
                  },
                ]
              : []),
          )
          .setTimestamp();

        await sendModLog(newMember.guild, embed);
      }

      // Timeout detection.
      const oldTimeout =
        oldMember.communicationDisabledUntilTimestamp;

      const newTimeout =
        newMember.communicationDisabledUntilTimestamp;

      if (
        newTimeout &&
        newTimeout > Date.now() &&
        newTimeout !== oldTimeout
      ) {
        const audit = await getModerator(
          newMember.guild,
          AuditLogEvent.MemberUpdate,
          newMember.id,
        );

        const embed = new EmbedBuilder()
          .setColor(0xe67e22)
          .setTitle("Member Timed Out")
          .addFields(
            {
              name: "Member",
              value: newMember.user.tag,
              inline: true,
            },
            {
              name: "User ID",
              value: newMember.id,
              inline: true,
            },
            {
              name: "Timeout Until",
              value: `<t:${Math.floor(newTimeout / 1000)}:F>`,
            },
            ...(audit
              ? [
                  {
                    name: "Moderator",
                    value: `${audit.moderator} (${audit.moderatorId})`,
                  },
                  {
                    name: "Reason",
                    value: audit.reason,
                  },
                ]
              : []),
          )
          .setTimestamp();

        await sendModLog(newMember.guild, embed);
      }
    },
  );

  // ========================================
  // MEMBER BANNED
  // ========================================

  client.on(Events.GuildBanAdd, async (ban) => {
    const audit = await getModerator(
      ban.guild,
      AuditLogEvent.MemberBanAdd,
      ban.user.id,
    );

    const embed = new EmbedBuilder()
      .setColor(0x992d22)
      .setTitle("Member Banned")
      .addFields(
        {
          name: "Member",
          value: ban.user.tag,
          inline: true,
        },
        {
          name: "User ID",
          value: ban.user.id,
          inline: true,
        },
        {
          name: "Moderator",
          value: audit
            ? `${audit.moderator} (${audit.moderatorId})`
            : "Unknown",
        },
        {
          name: "Reason",
          value: audit?.reason ?? "No reason provided",
        },
      )
      .setTimestamp();

    await sendModLog(ban.guild, embed);
  });

  // ========================================
  // MEMBER UNBANNED
  // ========================================

  client.on(Events.GuildBanRemove, async (ban) => {
    const audit = await getModerator(
      ban.guild,
      AuditLogEvent.MemberBanRemove,
      ban.user.id,
    );

    const embed = new EmbedBuilder()
      .setColor(0x2ecc71)
      .setTitle("Member Unbanned")
      .addFields(
        {
          name: "Member",
          value: ban.user.tag,
          inline: true,
        },
        {
          name: "User ID",
          value: ban.user.id,
          inline: true,
        },
        {
          name: "Moderator",
          value: audit
            ? `${audit.moderator} (${audit.moderatorId})`
            : "Unknown",
        },
        {
          name: "Reason",
          value: audit?.reason ?? "No reason provided",
        },
      )
      .setTimestamp();

    await sendModLog(ban.guild, embed);
  });

  console.log("[MOD LOGS] Moderation logging enabled.");
}
