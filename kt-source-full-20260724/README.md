# Knowledge Tree (KT)

KT is a responsive, local-first knowledge app with a luminous 3D-style Knowledge Brain, concept inspector, persistent knowledge capture, and an optional OpenAI tutor.

## Run it

For the visual-only prototype, open `index.html` in a browser. For Phase 2/3 features, run `node server.js` and open `http://127.0.0.1:8765`.

Run `node smoke-test.js` while the server is running to verify the core app and PWA endpoints.

To enable the AI tutor, add `GROQ_API_KEY` to `.env`. The key is read only by `server.js` and is never sent to the browser.

Background reminders use Web Push. Add VAPID values from `.env.example`, then run `npm install`. The browser subscription is saved in SQLite. `npm run reminders` sends due-review notifications; run it periodically with a scheduler when deploying KT.

## Production deployment

KT runs behind HTTPS with its Node API proxied under `/api/*`. Keep `.env` private, run `npm ci --omit=dev`, and use `start-kt.sh` plus `run-kt.sh` for process supervision. `backup-kt.sh` creates compressed SQLite snapshots, while `healthcheck-kt.sh` verifies the public API. Keep at least 14 days of backups and test restoring one before treating the deployment as disaster-recovery ready.

## Roadmap

- Phase 1: visual foundation and interactive brain prototype
- Phase 2: local knowledge capture, editing, browser persistence, and dynamic brain growth
- Phase 3: secure server-side OpenAI API integration with tutor, quiz, and knowledge-gap actions
- Phase 4: review engine, quizzes, and spaced repetition
- Phase 5: graph expansion, projects, export, and PWA support
