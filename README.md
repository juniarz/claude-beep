# Claude Alert Server

A lightweight Node.js server that plays a sound alert when Claude Code is waiting for permission, and sends Telegram notifications for alert lifecycle events.

## Setup

1. Copy the example environment file and fill in your values:

   ```bash
   cp .env.example .env
   ```

2. Edit `.env` with your configuration:

   ```env
   PORT=8765
   CLAUDE_ALERT_SECRET=your-secret
   CLAUDE_ALERT_SOUND=/System/Library/Sounds/Glass.aiff
   CLAUDE_ALERT_DONE_SOUND=/System/Library/Sounds/Basso.aiff
   TELEGRAM_TOKEN=your-telegram-bot-token
   TELEGRAM_CHAT_ID=your-telegram-chat-id
   ```

   - `PORT` — The port the server listens on (default: `8765`)
   - `CLAUDE_ALERT_SOUND` — Path to an audio file for `afplay` (macOS only), played in a loop while waiting for permission
   - `CLAUDE_ALERT_DONE_SOUND` — Path to a one-shot audio file for `afplay` (macOS only), played when the command completes
   - `TELEGRAM_TOKEN` / `TELEGRAM_CHAT_ID` — Optional. If set, the server sends Telegram notifications when alerts start, stop, or complete.

3. Start the server:

   ```bash
   node server.js
   ```

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/claude-alert/start` | Start the alarm sound |
| `POST` | `/claude-alert/stop` | Stop the alarm sound |
| `POST` | `/claude-alert/done` | Stop the alarm, play a completion sound, and send a completion notification |
| `GET` | `/health` | Health check |

## Running as a background service with PM2

### Install PM2 (if not already installed)

```bash
npm install -g pm2
```

### Start the service

```bash
pm2 start server.js --name claude-alert
```

### Useful PM2 commands

```bash
# Start the service (equivalent of `node server.js`)
pm2 start server.js --name claude-alert

# Stop the service
pm2 stop claude-alert

# Restart the service
pm2 restart claude-alert

# View live logs
pm2 logs claude-alert

# View status and auto-restart settings
pm2 status

# Make the service start automatically on system reboot
pm2 startup
pm2 save

# Delete the service from PM2's list
pm2 delete claude-alert
```

### Running with environment variables

PM2 can load your `.env` file automatically. Pass the `--env` flag with a named environment:

1. Create a `ecosystem.config.js`:

   ```js
   module.exports = {
     apps: [{
       name: "claude-alert",
       script: "server.js",
       env: {
         NODE_ENV: "development"
       },
       env_production: {
         NODE_ENV: "production"
       }
     }]
   };
   ```

2. Start with PM2:

   ```bash
   pm2 start ecosystem.config.js --env production
   ```

   Or install `dotenv` (already a dependency) and PM2 will pick up `.env` automatically when running from the project directory.
