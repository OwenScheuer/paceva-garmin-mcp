<p align="center"><img src=".github/header.jpg" alt="Paceva: your Garmin data, in Claude" width="100%"></p>

# Paceva for Garmin

Ask Claude, ChatGPT or any MCP app about your own Garmin data: sleep, HRV, Body Battery, stress, resting heart rate, steps and activities.

> "How did I sleep last night?"
> "Is my HRV trending down this month?"
> "Compare my last three long runs."
> "What could I run a half marathon in right now?"

**Free, open source and read-only.** It works with your own [Garmin Personal API key](https://connect.garmin.com/app/settings/personalApiToken) and can't change anything in Garmin Connect. For Claude and your editor it runs on your computer, so your data goes from Garmin to your computer to your AI app and never through anyone else's server. ChatGPT can only reach servers on the internet, so for ChatGPT the same tools run at `https://paceva.app/mcp`, which keeps nothing ([how](#chatgpt-hosted)).

## Set up

### Claude Desktop: one download

1. Download **[paceva-garmin.mcpb](https://paceva.app/download/paceva-garmin.mcpb)** and open it.
2. Claude asks for your Garmin key: open [Garmin Connect › Personal API Key](https://connect.garmin.com/app/settings/personalApiToken), select **Create Key**, copy it, paste it in.
3. Switch **Paceva for Garmin** on. Claude installs extensions switched off.
4. Ask Claude: "How did I sleep last night?"

### Everything else: one command

Needs [Node.js](https://nodejs.org) 20 or newer. In a terminal:

```sh
npx github:OwenScheuer/paceva-garmin-mcp
```

It opens Garmin for you, picks up the key once you've copied it, checks it with Garmin, and adds itself to **Claude Desktop, Claude Code, Cursor and Windsurf**, whichever you have. Restart the app and ask away.

For any other MCP app, add this to its MCP servers:

```json
"garmin": { "command": "npx", "args": ["-y", "github:OwenScheuer/paceva-garmin-mcp"] }
```

### ChatGPT (hosted)

ChatGPT only connects to servers on the internet, so paceva.app runs this same server for it at:

```
https://paceva.app/mcp
```

1. Open [chatgpt.com/plugins](https://chatgpt.com/plugins), select **+** and **Add custom MCP server** (on some accounts it's **Create MCP App**). If the + menu only offers *Create plugin* and *Upload plugin*, turn on **Developer mode** at [Settings › Security](https://chatgpt.com/settings/security) and reload.
2. Name it *Paceva for Garmin*, paste the address as the **Server URL**, choose **OAuth**, accept the warning and select **Create as a plugin**.
3. A paceva.app page opens. Paste your Garmin key and select **Connect**.
4. Install the plugin, then type **@** in a chat, pick Paceva for Garmin and ask away.

There's no Paceva account and nothing is stored. Paceva checks the key with Garmin, then encrypts it (AES-256-GCM) inside the OAuth tokens ChatGPT holds; only paceva.app can open them. Each tool call opens the token, asks Garmin and forgets. The same URL works in any other app that takes a remote MCP server with OAuth.

New key later? `npx github:OwenScheuer/paceva-garmin-mcp --new-key`. Check it's working: `npx github:OwenScheuer/paceva-garmin-mcp check`.

## What it can read

| Tool | What it gives your AI |
| --- | --- |
| `get_daily_overview` | One day at a glance: summary, sleep, HRV and Body Battery |
| `get_daily_summaries` | Steps, calories, resting HR, stress and intensity minutes per day |
| `get_sleep` | One night in detail, or nightly summaries over a range |
| `get_hrv` | Overnight HRV, baseline and status |
| `get_body_battery` | Charged, drained, high and low |
| `get_stress` · `get_steps` · `get_heart_rate` · `get_spo2` | Daily stress, steps, heart rate and Pulse Ox |
| `get_training_log` | Every activity in a period (up to a year) with Garmin's main fields: distance, time, speed, heart rate, power, TSS, fastest splits, time in zones |
| `list_activities` · `get_activity` | Your activities, and any one in full |
| `get_profile` | Profile settings and heart rate zones |
| `get_weight` · `get_fitness_age` · `get_hydration` · `get_food_log` · `get_menstrual_cycle` | The rest of what Garmin's Personal API offers |

**Just Garmin's data.** No scores, models or advice are added: every number is Garmin's, in Garmin's own field names and units. Ask "what could I run a 10K in?" and any prediction is your AI's own, made from that data.

Ranges are capped at 92 days per call (a year for the training log). Minute-by-minute series (heart rate through the day, sleep stages) come back as a count, min, max and average unless your AI asks for the full series.

Garmin's Personal API doesn't include training readiness, training status or recovery time, so neither does this.

## Your key and your privacy

- Your key is saved to `~/.config/garmin/connect-personal-api-key`, the same place Garmin's own tools look, readable only by you. You can also set `GARMIN_PERSONAL_API_KEY` instead.
- The short-lived access token Garmin issues is cached in `~/.config/paceva-garmin/token.json`, also readable only by you.
- The data your AI app reads is sent to that app's provider (for example Anthropic or OpenAI) as part of your chat, under their privacy terms.
- **Hosted (ChatGPT):** your key isn't stored on paceva.app. It travels encrypted inside ChatGPT's connection tokens, and data passes through paceva.app on its way to ChatGPT without being kept. See [paceva.app/privacy](https://paceva.app/privacy).
- To revoke access, delete the key in Garmin Connect.

Garmin's Personal API is for your own data. Each person uses their own key; please don't build a service that collects other people's keys.

## Troubleshooting

- **"Garmin didn't accept your Personal API key"**: it expired or was deleted. Run `npx github:OwenScheuer/paceva-garmin-mcp --new-key`. (For the Claude Desktop extension, update the key in Settings › Extensions.)
- **"No Garmin Personal API key found"**: run `npx github:OwenScheuer/paceva-garmin-mcp` in a terminal.
- **"Garmin is rate-limiting requests"**: wait a minute and ask again.

## Development

```sh
npm install
npm test
npm run build
./scripts/pack-mcpb.sh   # builds paceva-garmin.mcpb
```

Not affiliated with or endorsed by Garmin. Garmin and Garmin Connect are trademarks of Garmin Ltd. or its subsidiaries.

MIT licensed. Made by [Paceva](https://paceva.app).
