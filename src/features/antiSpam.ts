
import {
  Message,
  PermissionFlagsBits,
} from "discord.js";

// ==========================================
// ANTI-SPAM CONFIGURATION
// ==========================================

const SPAM_WINDOW_MS = 5_000;
const SPAM_TIMEOUT_MS = 24 * 60 * 60 * 1000;
const SPAM_LIMIT = 3;

interface SpamData {
  messages: Message[];
  warned: boolean;
  punished: boolean;
}

const spamTracker = new Map<string, SpamData>();

// ==========================================
// ANTI-SPAM HANDLER
// ==========================================

export async function handleAntiSpamMessage(
  message: Message,
): Promise<void> {
  if (!message.guild) return;
  if (message.author.bot) return;
  if (message.webhookId) return;

  const member = message.member;
  if (!member) return;

  // Exempt administrators and moderators
  if (
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.permissions.has(PermissionFlagsBits.ManageMessages)
  ) {
    return;
  }

  const key = `${message.guild.id}:${message.channelId}:${message.author.id}`;
  const now = Date.now();

  let data = spamTracker.get(key);

  if (!data) {
    data = {
      messages: [],
      warned: false,
      punished: false,
    };
  }

  // Remove messages outside the 5-second window
  data.messages = data.messages.filter(
    (msg) => now - msg.createdTimestamp <= SPAM_WINDOW_MS,
  );

  // Reset sequence after the window expires
  if (data.messages.length === 0) {
    data.warned = false;
    data.punished = false;
  }

  // Already punished for this sequence
  if (data.punished) return;

  data.messages.push(message);
  spamTracker.set(key, data);

  // ==========================================
  // SECOND MESSAGE = WARNING
  // ==========================================

  if (data.messages.length === 2 && !data.warned) {
    data.warned = true;

    await message.reply({
      content: `⚠️ ${message.author}, stop spamming! Another spam message will result in a 24-hour timeout.`,
      allowedMentions: {
        users: [message.author.id],
      },
    }).catch((error) => {
      console.error("[ANTI-SPAM WARNING ERROR]", error);
    });

    return;
  }

  // ==========================================
  // THIRD MESSAGE = DELETE + 24H TIMEOUT
  // ==========================================

  if (data.messages.length >= SPAM_LIMIT) {
    // Prevent duplicate punishment
    data.punished = true;
    spamTracker.set(key, data);

    const spamMessages = [...data.messages];

    // Delete all spam messages
    const deleteResults = await Promise.allSettled(
      spamMessages.map((msg) => msg.delete()),
    );

    const deletedCount = deleteResults.filter(
      (result) => result.status === "fulfilled",
    ).length;

    try {
      // Fetch fresh member data
      const freshMember = await message.guild.members.fetch(
        message.author.id,
      );

      // Apply 24-hour timeout
      await freshMember.timeout(
        SPAM_TIMEOUT_MS,
        "Repeated spam: 3 messages within 5 seconds.",
      );

      console.log(
        `[ANTI-SPAM] ${message.author.tag} timed out for 24 hours in ${message.guild.name}.`,
      );

      // Send confirmation only if channel supports sending
      if (message.channel.isSendable()) {
        await message.channel.send({
          content: `🔇 ${message.author} has been timed out for **24 hours** for spamming. **${deletedCount} spam messages** were deleted.`,
          allowedMentions: {
            users: [message.author.id],
          },
        }).catch((error) => {
          console.error("[ANTI-SPAM NOTIFICATION ERROR]", error);
        });
      }
    } catch (error) {
      console.error(
        "[ANTI-SPAM TIMEOUT ERROR]",
        error,
      );

      // Allow another attempt after timeout failure
      data.punished = false;
      spamTracker.set(key, data);

      if (message.channel.isSendable()) {
        await message.channel.send(
          `⚠️ I deleted the spam messages, but couldn't timeout ${message.author}. Please check my **Moderate Members** permission and role position.`,
        ).catch((sendError) => {
          console.error("[ANTI-SPAM ERROR NOTIFICATION]", sendError);
        });
      }
    }
  }
}
