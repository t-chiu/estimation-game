# Estimation game

A live estimation game for a room of people. Everyone joins on their phone with a name. The host shows one question at a time, everyone locks in a guess, and the host reveals the answer. A leaderboard page for the big screen updates as the game goes.

The title players see is set in `questions.json`. It has no dependencies and no build step. It needs Node 20 or newer.

## Run it

```
ADMIN_PASSWORD=choose-something GAME_PASSWORD=room-code node server.js
```

Every page asks for a password before it shows anything about the game. Players and the screen use the game password. The admin page uses the admin password, which also opens the other two. The screen shows the join address and the game password once it is unlocked, so the room can read both off the projector.

The server prints three sets of URLs. Use the printed LAN address (for example `http://192.168.1.20:3000/`), not `localhost`, so phones can reach it.

| Page | Path | Who it is for |
| --- | --- | --- |
| Players | `/` | Everyone playing, on their phones. Needs the game password. |
| Screen | `/board` | The projector. Shows the question, the answer when revealed, and the leaderboard. After a reveal the host can turn on Guesses to show what each player answered. Needs the game password. |
| Admin | `/admin` | The host. Runs the game. Needs the admin password. |

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Port to listen on. |
| `ADMIN_PASSWORD` | random | Admin password. If unset, a random one is generated and printed at startup. It changes on every start. |
| `GAME_PASSWORD` | random | Password for the player and screen pages. If unset, a random one is generated and printed at startup. It changes on every start, and everyone has to enter the new one. |
| `JOIN_URL` | the address the screen was opened at | The address the screen tells people to join at, for example `fermi.example.com`. Set it if you open the screen at `localhost`. |
| `DATA_DIR` | `data/` next to `server.js` | Folder for the saved game (`game.json`) and finished rounds (`round-1.json` and so on). |
| `QUESTIONS_FILE` | `questions.local.json` if it exists, otherwise `questions.json` | The question list. |

### Docker

```
docker build -t estimation-game .
docker run -p 3000:3000 \
  -e ADMIN_PASSWORD=choose-something \
  -e GAME_PASSWORD=room-code \
  -v estimation-data:/app/data \
  -v "$PWD/questions.local.json:/app/questions.local.json:ro" \
  estimation-game
```

The `estimation-data` volume keeps the saved game when the container restarts. The server runs as the non-root `node` user, so use a named volume as shown. A host folder may need its owner changed to match.

If you put a reverse proxy in front, turn off response buffering for `/api/events`. That is the stream that pushes live updates. Pages fall back to checking every 5 seconds if the stream is blocked.

## How a round runs

1. **Lobby.** Players open the player URL, enter the game password, and enter a name. The screen shows the join address and who is in.
2. **Question.** The host clicks **Start**. Every phone and the screen show the first question. Each player gets one guess, and it locks when they send it. The admin page and the screen count how many have answered.
3. **Reveal.** The host clicks **Reveal the answer**. The answer appears highlighted on every phone and on the screen, with the leaderboard. Anyone who did not answer scores 0 for that question.
4. The host clicks **Next** for each question, then **Show final results**.

Players can join late. They score 0 for the questions they missed.

Names are unique within a round, ignoring case. Someone who enters a name that is already in the round is connected to that player, with their guesses. This is how a player gets back in after closing the tab or switching phones. It also means a name is not a password. Anyone can pick up another player's seat by typing their name.

The game is saved after every change. If the server restarts, the round carries on where it was.

## Edit the questions

The `questions.json` in this repository holds sample questions. Keep your real questions out of git: copy it to `questions.local.json`, which git ignores, and edit that. The server uses `questions.local.json` when it exists and prints which file it loaded. To keep the file somewhere else, set `QUESTIONS_FILE` to its path.

Restart the server after editing. If the file has a mistake, the server prints what is wrong and exits.

```json
{
  "title": "EH2 Fermi",
  "intro": "One guess per question. Get as close as you can.",
  "questions": [
    {
      "question": "How many seconds are there in a year?",
      "answer": "31,536,000",
      "unit": "seconds",
      "note": "365 days x 24 x 60 x 60.",
      "color": "That is close to pi times ten million."
    }
  ]
}
```

Only `question` and `answer` are required. `title`, `intro`, `unit`, `note`, `color` and `id` are optional. `note` and `color` both appear with the answer when the host reveals it, and not before. Use `note` for how the answer is worked out and `color` for a fun line about it. The default `id` is `q1`, `q2` and so on, by position. Ids must be unique.

`answer` can be a number or text. These all work, and players can type them too:

- `31536000` and `31,536,000`
- `8e9` and `1.5e9`
- `10^9`, `1.5 x 10^9`, `1.5*10^9`, `1.5 × 10^9`
- `37 trillion`, `2.5 million`, `3.5k`, `4m`, `2 bn`, `1 tn`
- sums, like a calculator: `365 x 24 x 3600`, `50 * 25 * 2 * 1000`, `8 billion / 4`, `(2 + 3) x 10^6`

Words and suffixes are not case sensitive. The answer must be above zero.

Do not change the questions in the middle of a round. Old guesses would be scored against the new answers.

## How scoring works

For each question, the error factor is the bigger of `guess / answer` and `answer / guess`. A perfect guess has a factor of 1. A guess twice too high or half too low both have a factor of 2.

Each revealed question scores `1 / factor`. A perfect guess scores 1, a factor of 2 scores 0.5, and no answer scores 0. A player's score is the average over the questions revealed so far. Their multiplier is `1 / score`. Lower is better, and a player with no answers at all has no multiplier.

Points are shared out among counted players so that they add up to 100:

```
points = 100 × (1 / multiplier) ÷ sum of (1 / multiplier) over counted players
```

A counted player is anyone in the round who is not archived. For example, if three players have multipliers 1, 2 and 4, then 1/m is 1, 0.5 and 0.25. The sum is 1.75. Their points are 57.14, 28.57 and 14.29.

Players with the same score share a rank (1, 1, 3). Archiving or restoring a player changes everyone else's points.

## The admin page

Open `/admin` and log in with the admin password.

- The **control panel** shows the current question, its answer, how many have answered, and one button for the next step.
- The **table** ranks players with their multiplier, points and the error factor for each revealed question. While a question is open, `in` marks who has answered. Hover a cell to see the raw guess.
- **Archive** removes a player from scoring and the leaderboard. Use it for test entries or people who should not count. **Restore** brings them back.
- **New round** saves the current round as `round-N.json` in the data folder, removes everyone, and returns to the lobby. Use it after a dry run. Only one round is open at a time.
- **Export CSV** downloads `results.csv` with rank, name, status, multiplier, points, join time and one column per question.
- **Questions and answers** lists what the server loaded, so you can check the file.

## Tests

```
npm test
```
