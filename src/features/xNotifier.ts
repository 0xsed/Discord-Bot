
import {
  Client,
  EmbedBuilder,
  TextChannel,
} from "discord.js";

import {
  mkdir,
  readFile,
  writeFile,
} from "node:fs/promises";

import { join } from "node:path";

// ==========================================
// CONFIGURATION
// ==========================================

const X_USERNAME = "PaldoCryptoDAO";

const RSS_URL =
  "https://fxtwitter.com/PaldoCryptoDAO/feed.xml";

const ANNOUNCEMENT_CHANNEL_ID =
  "1579862399974907975";

const CHECK_INTERVAL = 60_000;

const STATE_DIRECTORY = join(process.cwd(), "data");

const STATE_FILE = join(
  STATE_DIRECTORY,
  "x-notifier.json",
);

// ==========================================
// TYPES
// ==========================================

interface XPost {
  id: string;
  link: string;
  text: string;
  date: Date;
  image?: string;
}

interface NotifierState {
  lastPostId: string;
}

let notifierStarted = false;
let isChecking = false;

// ==========================================
// XML HELPERS
// ==========================================

function getTagContent(
  xml: string,
  tag: string,
): string {
  const regex = new RegExp(
    `<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`,
    "i",
  );

  return xml.match(regex)?.[1]?.trim() ?? "";
}

function decodeHtml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) =>
      String.fromCodePoint(Number(code)),
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      String.fromCodePoint(parseInt(code, 16)),
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ==========================================
// FETCH X POSTS
// ==========================================

async function fetchXPosts(): Promise<XPost[]> {
  const response = await fetch(RSS_URL, {
    headers: {
      "User-Agent": "ShiroBot-X-Notifier/1.0",
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(
      `RSS request failed: HTTP ${response.status}`,
    );
  }

  const xml = await response.text();

  if (!xml.includes("<rss")) {
    throw new Error("Invalid RSS response.");
  }

  const items =
    xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];

  const posts: XPost[] = [];

  for (const item of items) {
    const link = getTagContent(item, "link");

    const match = link.match(
      new RegExp(
        `https?://(?:www\\.)?(?:x\\.com|twitter\\.com)/${X_USERNAME}/status/(\\d+)`,
        "i",
      ),
    );

    if (!match) continue;

    const id = match[1];

    const description = getTagContent(
      item,
      "description",
    );

    const title = getTagContent(item, "title");

    const text = decodeHtml(
      description || title,
    );

    const dateValue = getTagContent(
      item,
      "pubDate",
    );

    const date = new Date(dateValue);

    if (!text || Number.isNaN(date.getTime())) {
      continue;
    }

    const enclosure = item.match(
      /<enclosure\b[^>]*url=["']([^"']+)["']/i,
    );

    const image = enclosure?.[1]
      ? decodeHtml(enclosure[1])
      : undefined;

    posts.push({
      id,
      link,
      text,
      date,
      image,
    });
  }

  return posts.sort((a, b) => {
    if (BigInt(a.id) < BigInt(b.id)) return -1;
    if (BigInt(a.id) > BigInt(b.id)) return 1;

    return 0;
  });
}

// ==========================================
// STATE MANAGEMENT
// ==========================================

async function loadState(): Promise<NotifierState | null> {
  try {
    const content = await readFile(
      STATE_FILE,
      "utf8",
    );

    return JSON.parse(content) as NotifierState;
  } catch {
    return null;
  }
}

async function saveState(
  state: NotifierState,
): Promise<void> {
  await mkdir(STATE_DIRECTORY, {
    recursive: true,
  });

  await writeFile(
    STATE_FILE,
    JSON.stringify(state, null, 2),
    "utf8",
  );
}

// ==========================================
// SEND DISCORD ANNOUNCEMENT
// ==========================================

async function announcePost(
  client: Client,
  post: XPost,
): Promise<void> {
  const channel = await client.channels.fetch(
    ANNOUNCEMENT_CHANNEL_ID,
  );

  if (
    !channel ||
    !channel.isTextBased() ||
    !("send" in channel)
  ) {
    throw new Error(
      "X announcement channel not found or not sendable.",
    );
  }

  const embed = new EmbedBuilder()
    .setColor(0x1DA1F2)
    .setAuthor({
      name: `New post from @${X_USERNAME}!`,
      url: `https://x.com/${X_USERNAME}`,
    })
    .setDescription(
      post.text.length > 4000
        ? post.text.slice(0, 3997) + "..."
        : post.text,
    )
    .setURL(post.link)
    .setTimestamp(post.date);

  if (
    post.image &&
    /\.(jpg|jpeg|png|webp)(\?|$)/i.test(post.image)
  ) {
    embed.setImage(post.image);
  }

  await (channel as TextChannel).send({
    content: "Check out the new post on X! @everyone",

    embeds: [embed],

    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: "View Post on X",
            url: post.link,
          },
        ],
      },
    ],

    allowedMentions: {
      parse: ["everyone"],
    },
  });
}

// ==========================================
// CHECK FOR NEW POSTS
// ==========================================

async function checkForNewPosts(
  client: Client,
): Promise<void> {
  if (isChecking) return;

  isChecking = true;

  try {
    const posts = await fetchXPosts();

    if (posts.length === 0) {
      console.log(
        "[X NOTIFIER] No posts found in feed.",
      );

      return;
    }

    const state = await loadState();

    // First startup:
    // Save latest post without announcing old posts.

    if (!state) {
      const newestPost = posts[posts.length - 1];

      await saveState({
        lastPostId: newestPost.id,
      });

      console.log(
        `[X NOTIFIER] Initialized. Latest post: ${newestPost.id}`,
      );

      return;
    }

    const newPosts = posts.filter(
      (post) =>
        BigInt(post.id) > BigInt(state.lastPostId),
    );

    if (newPosts.length === 0) {
      return;
    }

    for (const post of newPosts) {
      await announcePost(client, post);

      await saveState({
        lastPostId: post.id,
      });

      console.log(
        `[X NOTIFIER] Announced post: ${post.id}`,
      );
    }

  } catch (error) {
    console.error(
      "[X NOTIFIER ERROR]",
      error,
    );
  } finally {
    isChecking = false;
  }
}

// ==========================================
// START NOTIFIER
// ==========================================

export function startXNotifier(
  client: Client,
): void {
  if (notifierStarted) return;

  notifierStarted = true;

  console.log("--------------------------------");
  console.log("X Notifier: Starting...");
  console.log(`X Account: @${X_USERNAME}`);
  console.log(
    `Channel ID: ${ANNOUNCEMENT_CHANNEL_ID}`,
  );
  console.log("Check interval: 60 seconds");
  console.log("--------------------------------");

  void checkForNewPosts(client);

  setInterval(() => {
    void checkForNewPosts(client);
  }, CHECK_INTERVAL);
}
