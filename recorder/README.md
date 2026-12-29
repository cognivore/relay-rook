# Rook Score for Chessnut Pro

*AI-assisted text by GPT-6. The reasoning effort setting was unavailable.*

## Record the first game

1. Set up the pieces. In **Settings** choose the colour on the board’s normal White side. For a different start, enter the full FEN before connecting. **Flip view** changes only the display.
2. Leave the board free of other Bluetooth clients. Choose **Connect Pro**, allow Bluetooth and select the board. Keep the app in the foreground. Wait for a fresh reading that matches the start.
3. Play at normal speed. In **Casual** you can restore an earlier position and play a different reply. **Sensors** shows the last reading. **Score** shows the interpretation, which can change as the players straighten pieces. **Tournament** hides live interpretation.
4. Leave both kings on the centre squares for three seconds. Either king can go on either square of the pair. After signing, restore the starting position for a new game.

| Result | Squares |
| --- | --- |
| White wins | d5 and e4 |
| Black wins | d4 and e5 |
| Draw | Any adjacent pair within d4, d5, e4 and e5 sharing a file or rank |

**Settings** supports 0.25 to 60 seconds or manual signing. A changed king placement, unreadable report or reported disconnection cancels the hold. A quiet, connected board can sign without a second report. A radio failure that the device has yet to detect is indistinguishable from silence. The gesture records the result. Players or an arbiter can supply a reason.

**Save PGN** keeps confirmed moves. After signing, if multiple histories still fit, **Save annotated PGN** includes one legal line with the choices marked in comments. **Confirmed PGN** keeps the agreed portion. The signature records the outcome. An estimated move never becomes confirmed through signing. **Review the score** shows alternatives. **Save trace** preserves the original observations and decisions for replay. Save the annotated file too if you need the exact estimate from this engine version.

Games are stored on this device. If saving stalls, leave the app open, save each pending trace and use **Retry save**. At eight queued games the app pauses to preserve them. Reconnect after recovery. In **Archive**, use **Open trace** for a saved file. Continuing a recording preserves the original. Simulated traces stay separate from live games.

## Play through a bad reading

Leave **Board warning** on and try **Settings → Test sound** before a casual game. If one position still has no explanation after two seconds, the app beeps once and asks you to check the board. Muting it leaves the visual warning on. The beep makes no ruling about legality. An ordinary lift, competing legal histories and a king gesture stay quiet.

Keep playing while someone centres a piece. A piece sliding along a file may light up several squares, even one past the intended destination. The live score can move back. On a board that reports repeatedly, a second sample of a passing square can still be provisional. A later reply can settle it. If the board looks right but the warning persists, save the trace including the moves on both sides of the problem.

For a quick physical check, play **1. e4 e5 2. Bc4 Nc6**. Slide the bishop from f1 through c4 to b5 and back to c4, with Black already lifting the b8 knight. Continue **3. Bxf7+ Kxf7**. The final line should contain one bishop move to c4 and the capture. Try the same sequence at different speeds. Keep the original reports for any mismatch.

Try both simulated captures with **Archive → Open trace** using [the d2 trace](samples/rook-capture-d2.rook) and [the d3 trace](samples/rook-capture-d3.rook). The first fourteen readings match. Watch where the rook settles and compare the signed moves in the two PGNs.

## What the sensors can establish

Choose **Try a game → An unresolved order**. A single report after **1. e4 e5 2. Nf3** has the same squares as **1. Nf3 e5 2. e4**. The next landing can sometimes settle the order. In **En passant settles a tie**, the capture proves which pawn just advanced. With two independent knight moves, even the full FEN after **1. Nf3 Nf6 2. Nc3** is identical to that after **1. Nc3 Nf6 2. Nf3**. No additional search of that observation can reveal the actual order.

A precise limit depends on what was observed. Start from the standard position and assume the exact number of legal half-moves is known. Keep just the final placement, with no intermediate contacts, individual identities within a piece type, clocks, takebacks or other evidence. Group all possible histories by this observation. A single guess can be right for at most one history per group. With equal probability per history the best possible fraction is the number of groups divided by the number of histories. For a known nonuniform distribution, sum the probability of the most likely history in each group. An engine preference is not a measured probability.

| Half-moves | Legal histories | Distinct placements | Histories with unique placement | Largest group | Uniform ceiling |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 20 | 20 | 20 | 1 | 100% |
| 2 | 400 | 400 | 400 | 1 | 100% |
| 3 | 8,902 | 5,362 | 1,862 | 4 | 60.23% |
| 4 | 197,281 | 71,852 | 9,373 | 16 | 36.42% |

Run `npm run ambiguity -- --long` to reproduce every group size with chess.js. In this opening bound, one more exact placement after ply two distinguishes every history ending at ply three or four. The calculation does not bound typical play or establish completeness of the recorder’s bounded search.

After signing, the app looks at the first point where the histories differ. It favours the shorter history, then the smaller accumulated mismatch with the readings, then a move with board contact over one reconstructed from a gap or displacement. These preferences can be wrong. If multiple moves still tie, the app sends Stockfish 19 Lite the position before the fork and only the tied moves. The PGN names the reason at each fork and lists all the alternatives. It keeps only histories with the chosen move and repeats at later forks. A shorter line wins when the alternative is stopping or playing on. The PGN explains that case separately. The engine receives no player details and the live recorder receives no evaluation. Going back in the replay discards the pending comparison.

The signed app runs the single-threaded WebAssembly build offline, with 6,000 nodes per fork, an 8 MiB hash and eight seconds for the whole job. The simulator, CLI and fallback use **Rook search**, a two-ply material and position search over chessops legal moves. If the worker fails or proposes an unlisted move, the app identifies the fallback. Neither estimate changes the saved evidence. Stockfish.js 19.0.2 is distributed under GPLv3. Source and build instructions are at https://github.com/nmrugg/stockfish.js/tree/v19.0.2 and the app includes the licence in **Settings → Recording and privacy**.

## Test a board

Start in **Test board** with an empty board. Move the selected piece through the 64 targets, lifting it between readings. Export the CSV. Report intervals alone cannot measure the physical delay of a lift or landing. For that test, film the pieces and display together with a visible clock. Compare each move against the trace, including any missing intermediate readings.

## Build from this directory

Use Node 24.2 or newer and npm. The browser tests take a Chrome executable path from `CHROME` and default to the usual macOS installation.

```text
npm ci
npm run check
npm test
npm run build
npm run browser
```

Run `rust-script prepare.rs` to generate the offline assets, native protocol definitions and icons. Keep the reviewed GM3 distribution in the ignored file `gm3.local` or use `rust-script prepare.rs --board /absolute/path/to/gm3.js` and run `npm run browser:board`. The renderer must match the digest in `prepare.rs`. Play, replay and sensor diagnostics open in **GM3**. Select **2D** to switch to the matching Rook pieces. Devices without WebGL and builds without the renderer open in 2D. Only one board is active at a time. In GM3, **Overhead** starts with a 24° tilt. **Isometric** looks along the board diagonal with equal axis scales. **Perspective** shows the far rank at a smaller scale. Choose **Rotate** and drag sideways to turn or vertically to tilt. **Done** returns to square selection. **Reset view** restores the selected camera.

- Apple builds use XcodeGen. Run `xcodegen generate --spec apple/project.yml`, open `apple/RookScore.xcodeproj` and choose **RookMac** (macOS 14+) or **RookPhone** (iOS 16.4+). Configure signing for the chosen device. The Mac scheme expects a Developer ID Application identity.
- Android builds use Java 17, Android SDK 36, build tools 36.0.0 and Gradle 8.14.4. Run `gradle -p android :app:assembleDebug` for Android 12+. The test radio is a separate target, built with `gradle -p android -ProokLab :lab:assembleDebug`.

## Capture through an existing Relay Rook connection

Run `npm run record -- --help` for options. The CLI requests status on the local socket and listens for new reports. It leaves the existing board connection in place. Use an existing output directory. Each game gets a private subdirectory with `trace.rook`, `confirmed.pgn`, `live.pgn` and `estimate.pgn`. Ctrl+C ends capture.

```text
npm run record -- --out .
npm run record -- --replay /absolute/path/to/trace.rook --out .
```

## Reproduce faults

See [the blitz replay results](REPLAY.md) for the score differences across Lichess rating bands, World Blitz, drag paths and delayed reports. The games are real and the sensor faults are simulated.

`npm run simulation` creates `dist/rook-sim.js` for an offline browser. The virtual radio interprets the same board events as the app through the shared receiver, table and recorder. It has no access to a physical board or the local archive.

```js
const run = RookSimulation.simulate("bishop", 0, 0, 0, 3000, "storm", 17)
```

The arguments select a scenario from `RookSimulation.menu`, scan period, placement delay, lift delay, hold time, a profile from `RookSimulation.faults`, a seed and an optional fixed transport delay of 0–2,000 ms. This example drops the knight reply and bishop capture, then recovers both from the recapture. Sensor timings are whole milliseconds from 0 to 500. A zero period reports changes. Use `null` for manual signing. Seeds range from 0 to 999999. Compare `run.records`, `run.confirmedPgn`, `run.estimate` and `run.trace`.

Try `simulate("drag", 50, 10, 50, 3000, "burst", 1, 250)` to add a quarter second to every delivery and queue some reports for another 200–700 ms. Switch to `"freeze"` to leave a single square stale while others change, or `"sweep"` to read the ranks at different times. In sweep mode a zero interval means an 80 ms scan. A fixed delay shifts the entire stream. Different lift and placement delays can change the apparent order of events. The simulator marks a warning on the timeline and stays silent.

Try `simulate("pawn", 0, 0, 0, 3000, "storm", 1)` on the same object. The first report of e4 is lost. A displaced pawn reads on f3 while Black replies. The players straighten it as White lifts a bishop. Step through e5 and the next reply to see the corrected line. With `"twice"`, the link drops once in each half of play if there are enough changes. The previous link sends a late callback on each reconnection. Very short examples have a single interruption.

- `npm run opening` compares the Lichess chessops generator with chess.js for every three-ply opening. It checks legal move order, notation, resulting positions and delayed recovery after the next reply. Reproducing the order matters for choices saved in earlier traces.
- `npm run stress -- --seed=17` uses synthetic games. To inspect a single failure use `node tests/stress.mts --seed=17 --case=variable:0`.
- `node tests/stress.mts --radio --seed=17` checks single and repeated outages. Add `--case=radio-twice:0` to inspect the first game with both interruptions.
- `npm run stress:scans` replays every GM3 scenario across all connection profiles, six combinations of scan and sensor delays and three seeds. It checks the confirmed PGN against the moves played, the three-second signing hold, the partial label on shortened signed games and replay of the downloaded trace. An unsigned game may still have provisional moves.
- For tournament replay, decompress the December 2024 or December 2025 Lichess broadcast archive from https://database.lichess.org/#broadcasts as `evidence/2024.pgn` or `evidence/2025.pgn`. The reader checks the edition digest before returning games. Run `node tests/stress.mts --blitz=2025` or `rust-script tests/sweep.rs 17 4 --blitz=2025` for four workers. Archive moves come from Lichess broadcasts under CC BY-SA 4.0. Sensor faults, timings and king placements are simulated.

- With the same archive, `npm run stress:handling -- --blitz=2024 --mode=overshoot --seed=39247` tests slides past the target and returns. Select `asymmetric` for different lift and placement delays, `sweep` for staggered scans, `burst` or `freeze` for lag spikes, or `combined` for overlapping faults. Add `--game=642` for the observations and moves of one game. To distribute the full set, run `rust-script tests/sweep.rs 39247 16 --blitz=2024 --handling`. Each worker has its own seed. Use the seed in its JSON file to reproduce a case. Measurement runs write results even on mismatches. Read the counts and issues in each file.

- For the rating test use the first 134,217,728 bytes of the decompressed PGN from https://database.lichess.org/standard/lichess_db_standard_rated_2025-12.pgn.zst as `evidence/ratings.pgn`. The reader verifies the prefix digest and discards the last incomplete entry. Run `rust-script tests/sweep.rs 90211724 6 --rated=0 --handling` in a fresh output directory per group. Groups 0 to 3 require both online ratings below 1200, 1200–1599, 1600–1999 and at least 2000 respectively. Each group defaults to the first 1,024 eligible standard blitz scores with moves. Append `:2` or `:3` to select the next two disjoint sets of 1,024. For samples `:4` through `:9` put the first 402,653,184 decompressed bytes of the same archive in `evidence/ratings-long.pgn`. These samples continue counting from the start of that archive. Use `:10` with the extended prefix for the next 400 games per band. This shorter sample covers eligible games 9,217 through 9,616. The reader checks a separate digest for the extended prefix. For example, `--rated=0:2` selects eligible games 1,025 through 2,048 in the lowest band. Game numbers are zero-based within a sample. These are chronological samples of online games. Only the chess moves and result drive the simulation. All sensor readings and handling times are synthetic.
- The rating run also compares the solver’s leading line, Rook search and the exact bundled Stockfish build. Add `--compare` to a direct `node tests/handling.mts` run to measure this on tournament scores. A candidate is counted correct only if every ply matches. The engine receives no hidden answer. A stop with no competing move is counted separately.

Count incorrect signed moves, shorter marked scores and temporary false confirmations separately. A matching final position alone cannot verify a game.
