export interface NotifyResult {
  sent: boolean;
  channel: "line" | "none";
  reason?: string;
}

/**
 * Sends a push message via LINE Messaging API when LINE_CHANNEL_ACCESS_TOKEN
 * and the recipient's LINE user ID are configured. Never throws on network failure.
 */
export async function sendLinePushMessage(
  lineUserId: string | null | undefined,
  text: string
): Promise<NotifyResult> {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim();
  if (!token || !lineUserId?.trim()) {
    return {
      sent: false,
      channel: "none",
      reason: !token ? "LINE_CHANNEL_ACCESS_TOKEN not configured" : "Recipient line_user_id not set",
    };
  }

  try {
    const response = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        to: lineUserId.trim(),
        messages: [{ type: "text", text: text.slice(0, 4500) }],
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      return {
        sent: false,
        channel: "line",
        reason: `LINE API HTTP ${response.status}: ${errText.slice(0, 200)}`,
      };
    }

    return { sent: true, channel: "line" };
  } catch (err) {
    return {
      sent: false,
      channel: "line",
      reason: err instanceof Error ? err.message : "Network error",
    };
  }
}
