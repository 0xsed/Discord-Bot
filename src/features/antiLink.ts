
import {
  EmbedBuilder,
  Message,
  PermissionFlagsBits,
} from "discord.js";

// ==========================================
// CONFIGURATION
// ==========================================

// Roles allowed to send links in all channels.
const ALLOWED_LINK_ROLE_IDS: string[] = [
  "1201483694507040768",
  "1496721835277025351",
  "1451247966533976194",
  "1259400504820109342",
  "1433801929766735893",
];

// Everyone can send links in this channel.
const LINK_ALLOWED_CHANNEL_ID = "1201482220741861417";

// Anti-Link log channel ID.
const ANTI_LINK_LOG_CHANNEL_ID = "1579150120451178627";

// Timeout duration: 24 hours.
const LINK_TIMEOUT_MS = 24 * 60 * 60 * 1000;

// Warning counter.
const linkWarnings = new Map<string, number>();

// Link detection.
const LINK_REGEX =
  /(https?:\/\/\S+|www\.\S+|discord\.gg\/\S+|discord(?:app)?\.com\/invite\/\S+|(?:^|\s)[\w-]+\.(?:com|net|org|gg|io|co|dev|app|xyz|ph|me|tv)(?:\/\S*)?)/i;

// ==========================================
// LOGGING
// ==========================================

async function logLinkViolation(
  message: Message,
  violation: number,
  action: string,
  originalContent: string,
) {
  const guild = message.guild;
  if (!guild) return;

  const logChannel = await guild.channels
    .fetch(ANTI_LINK_LOG_CHANNEL_ID)
    .catch((error) => {
      console.error("[ANTI-LINK] Failed to fetch log channel:", error);
      return null;
    });

  if (!logChannel) {
    console.error("[ANTI-LINK] Log channel not found.");
    return;
  }

  if (!logChannel.isSendable()) {
    console.error("[ANTI-LINK] Log channel is not sendable.");
    return;
  }

  const embed = new EmbedBuilder()
    .setColor(0x3498db)
    .setTitle("Anti-Link Violation")
    .addFields(
      {
        name: "Member",
        value: `${message.author.tag} (<@${message.author.id}>)`,
        inline: false,
      },
      {
        name: "User ID",
        value: message.author.id,
        inline: true,
      },
      {
        name: "Violation",
        value: `#${violation}`,
        inline: true,
      },
      {
        name: "Channel",
        value: `<#${message.channelId}>`,
        inline: true,
      },
      {
        name: "Channel ID",
        value: message.channelId,
        inline: true,
      },
      {
        name: "Original Message / Link Sent",
        value: originalContent.slice(0, 1000) || "[No text content]",
        inline: false,
      },
      {
        name: "Action Taken",
        value: action,
        inline: false,
      },
    )
    .setFooter({ text: `Server: ${guild.name}` })
    .setTimestamp();

  try {
    await logChannel.send({ embeds: [embed] });
    console.log(
      `[ANTI-LINK] Violation #${violation} logged successfully.`,
    );
  } catch (error) {
    console.error("[ANTI-LINK] Failed to send log:", error);
  }
}

// ==========================================
// PUBLIC WARNING
// ==========================================

async function sendPublicWarning(
  message: Message,
  content: string,
) {
  if (!message.channel.isSendable()) {
    console.error("[ANTI-LINK] Cannot send warning in this channel.");
    return;
  }

  await message.channel.send({
    content,
    allowedMentions: {
      users: [message.author.id],
    },
  }).catch((error: Error) => {
    console.error("[ANTI-LINK] Failed to send public warning:", error);
  });
}

// ==========================================
// ANTI-LINK HANDLER
// ==========================================

export async function handleAntiLinkMessage(message: Message) {
  if (!message.guild) return;
  if (message.author.bot) return;

  // Skip link moderation in the designated allowed channel.
  if (message.channelId === LINK_ALLOWED_CHANNEL_ID) return;

  if (!LINK_REGEX.test(message.content)) return;

  const originalContent = message.content;

  const member = await message.guild.members
    .fetch(message.author.id)
    .catch(() => null);

  if (!member) return;

  // Administrators are exempt.
  if (member.permissions.has(PermissionFlagsBits.Administrator)) {
    return;
  }

  // Members with allowed roles can send links in any channel.
  const hasAllowedRole = member.roles.cache.some((role) =>
    ALLOWED_LINK_ROLE_IDS.includes(role.id),
  );

  if (hasAllowedRole) return;

  // Delete unauthorized link.
  const deleted = await message.delete()
    .then(() => true)
    .catch((error: Error) => {
      console.error("[ANTI-LINK] Failed to delete message:", error);
      return false;
    });

  if (!deleted) return;

  // Count violations per member per server.
  const warningKey = `${message.guild.id}:${message.author.id}`;
  const violations = (linkWarnings.get(warningKey) || 0) + 1;

  linkWarnings.set(warningKey, violations);

  // ==========================================
  // FIRST VIOLATION
  // ==========================================

  if (violations === 1) {
    const action = "Message deleted. First warning issued.";

    await sendPublicWarning(
      message,
      `<@${message.author.id}> Your message was deleted because you sent an unauthorized link. This is your first warning. Repeating this will result in a 24-hour timeout.`,
    );

    await member.send({
      embeds: [
        new EmbedBuilder()
          .setColor(0x3498db)
          .setTitle("Link Warning")
          .setDescription(
            `You are not allowed to send links in **${message.guild.name}**.\n\nYour message was deleted. This is your first warning. Repeating this will result in a 24-hour timeout.`,
          ),
      ],
    }).catch((error: Error) => {
      console.error("[ANTI-LINK] Could not DM member:", error);
    });

    await logLinkViolation(
      message,
      violations,
      action,
      originalContent,
    );

    return;
  }

  // ==========================================
  // SECOND AND SUBSEQUENT VIOLATIONS
  // ==========================================

  const timeoutSuccess = await member
    .timeout(
      LINK_TIMEOUT_MS,
      "Repeated unauthorized link posting.",
    )
    .then(() => true)
    .catch((error: Error) => {
      console.error("[ANTI-LINK] Failed to timeout member:", error);
      return false;
    });

  const action = timeoutSuccess
    ? "Message deleted. Member timed out for 24 hours."
    : "Message deleted, but the 24-hour timeout failed.";

  await sendPublicWarning(
    message,
    timeoutSuccess
      ? `<@${message.author.id}> Your message was deleted because you repeatedly sent unauthorized links. You have been timed out for 24 hours.`
      : `<@${message.author.id}> Your message was deleted because you repeatedly sent unauthorized links. The bot failed to apply the timeout. Please contact a moderator.`,
  );

  await member.send({
    embeds: [
      new EmbedBuilder()
        .setColor(0x3498db)
        .setTitle("24-Hour Timeout")
        .setDescription(
          timeoutSuccess
            ? `You repeatedly sent unauthorized links in **${message.guild.name}**. You have been timed out for 24 hours.`
            : `You repeatedly sent unauthorized links in **${message.guild.name}**. The bot could not apply your timeout. Please contact a moderator.`,
        ),
    ],
  }).catch((error: Error) => {
    console.error("[ANTI-LINK] Could not DM member:", error);
  });

  await logLinkViolation(
    message,
    violations,
    action,
    originalContent,
  );
}
