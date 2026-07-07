/**
 * Fake Telegram customer. Sends realistic Bot API updates to the SavdoOS webhook and
 * prints the seller's replies (polled from the telegram-mock outbox).
 *
 * Usage:
 *   bun run simulate                                  # interactive chat as "Aziza"
 *   bun run simulate -- --name Bekzod --chat 2002     # another customer/thread
 *   bun run simulate -- --business                    # business_message update shape (ADR-003)
 *   bun run simulate -- --send "Salom!"               # one-shot message, then wait for a reply
 *   bun run simulate -- --contact +998935550101       # share phone (contact button)
 *   bun run simulate -- --location 41.311,69.279      # drop a location pin
 */

export {};

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}
const has = (name: string) => args.includes(`--${name}`);

const API = process.env.PUBLIC_API_URL ?? "http://localhost:3100";
const MOCK = process.env.TELEGRAM_API_BASE ?? "http://localhost:3010";
const SECRET = process.env.TELEGRAM_WEBHOOK_SECRET ?? "local-dev-telegram-secret";
const CHANNEL = flag("channel") ?? "mock-bot-001";
const CHAT_ID = flag("chat") ?? "1001";
const NAME = flag("name") ?? "Aziza";
const BUSINESS = has("business");

let updateId = Date.now() % 1_000_000_000;
let messageId = updateId;

function baseMessage(): Record<string, unknown> {
  return {
    message_id: messageId++,
    from: { id: Number(CHAT_ID), first_name: NAME },
    chat: { id: Number(CHAT_ID), type: "private" },
    date: Math.floor(Date.now() / 1000),
    ...(BUSINESS ? { business_connection_id: "biz-conn-1" } : {}),
  };
}

async function sendUpdate(message: Record<string, unknown>): Promise<void> {
  const update = {
    update_id: updateId++,
    [BUSINESS ? "business_message" : "message"]: message,
  };
  const res = await fetch(`${API}/webhooks/telegram/${CHANNEL}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": SECRET,
    },
    body: JSON.stringify(update),
  });
  if (!res.ok) console.error(`[simulator] webhook rejected: ${res.status} ${await res.text()}`);
}

const sendText = (text: string) => sendUpdate({ ...baseMessage(), text });

async function pollReplies(): Promise<void> {
  let since = 0;
  // skip anything already in the outbox from previous sessions
  const initial = await fetch(`${MOCK}/outbox?chat_id=${CHAT_ID}`).then(
    (r) => r.json() as Promise<{ entries: { seq: number }[] }>,
  );
  since = initial.entries.at(-1)?.seq ?? 0;

  setInterval(async () => {
    try {
      const data = (await fetch(`${MOCK}/outbox?chat_id=${CHAT_ID}&since=${since}`).then((r) =>
        r.json(),
      )) as { entries: { seq: number; text: string }[] };
      for (const e of data.entries) {
        since = e.seq;
        console.log(`\x1b[36m[do'kon]\x1b[0m ${e.text}`);
      }
    } catch {
      // mock server not up yet — keep polling
    }
  }, 700);
}

console.log(
  `[simulator] ${NAME} (chat ${CHAT_ID}) → ${API}/webhooks/telegram/${CHANNEL} ` +
    `(${BUSINESS ? "business_message" : "message"} shape)`,
);
await pollReplies();

if (flag("contact")) {
  await sendUpdate({
    ...baseMessage(),
    contact: { phone_number: flag("contact"), first_name: NAME, user_id: Number(CHAT_ID) },
  });
  console.log("[simulator] contact shared");
}
if (flag("location")) {
  const [lat, lng] = (flag("location") ?? "41.311,69.279").split(",").map(Number);
  await sendUpdate({ ...baseMessage(), location: { latitude: lat, longitude: lng } });
  console.log("[simulator] location sent");
}
if (flag("send")) {
  await sendText(flag("send") as string);
  console.log(`\x1b[33m[${NAME}]\x1b[0m ${flag("send")}`);
} else if (!flag("contact") && !flag("location")) {
  console.log("[simulator] interactive mode — type a message and press Enter (Ctrl+C to quit)");
  process.stdout.write("> ");
  for await (const line of console) {
    const text = line.trim();
    if (text) {
      await sendText(text);
    }
    process.stdout.write("> ");
  }
}
