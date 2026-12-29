# What Rook Score recovered in blitz replays

*AI-assisted text by GPT-6. The reasoning effort setting was unavailable.*

**29 December 2026 · Rook Score `2b908ca`**

The confirmed PGN matched the whole game in **95.60%** of rated blitz replays and **92.39%** of World Blitz replays. The fresh check on 1,600 additional games came in at **95.57%**. When games of similar length are compared, exact scores varied by just 0.16 percentage points between the four online rating bands.

Slides, overshoots and knight drags produced no wrong signed moves across the 89,409 replays of those patterns in the main comparison. A frozen square or a scan that caught two moves at once was much harder. Keep the confirmed PGN for the score, the annotated PGN for a possible continuation and the trace for investigating a discrepancy.

These tests use published chess moves with simulated hand movements, sensor readings, delays and result gestures. The test gives every fault profile equal weight. It cannot tell us how often a Chessnut Pro has each fault or how fast a real board detects a piece.

## Reading the counts

The three columns after the replay count describe whole confirmed PGNs. **Exact** means every half-move matches the source in order. **Short** means a correct prefix with one or more missing half-moves. **Wrong** means at least one difference, including any extra move. A correct final placement alone earns no credit. The last three columns apply the same scoring to the annotated export, keeping an undisputed score as it is.

| Source | Replays | Exact | Short | Wrong | Annotated exact | Annotated short | Annotated wrong |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Rated blitz | 196,608 | 187,956 | 8,394 | 258 | 194,932 | 146 | 1,530 |
| World Blitz | 41,816 | 38,633 | 3,119 | 64 | 41,242 | 152 | 422 |

The recorder signed the supplied result in all 238,424 replays. The test placed both kings in the pattern for that result, allowed a three-second hold and checked the exported result. This tests registration. It says nothing about who should win a dispute.

A stricter question is how many games survived every pattern. All eight replays were exact for 17,718 of the 24,576 rated games and 3,269 of the 5,227 World Blitz games. At least one replay contained a wrong move for 252 rated games and 61 World Blitz games. A single game could finish short under one fault and contain a wrong move under another.

## A fresh check after the last change

We held back another 400 games in each rating band until we had built the recorder at `2b908ca`. Neither the chess moves nor these fault schedules were used to tune it. The eight profiles gave 12,233 exact scores (95.57%), 545 correct prefixes (4.26%) and 22 wrong scores (0.17%). Each row covers 3,200 replays.

| Rating | Exact | Exact % | Short | Wrong | Annotated exact | Annotated wrong |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| under 1200 | 3,068 | 95.88% | 124 | 8 | 3,166 | 34 |
| 1200–1599 | 3,046 | 95.19% | 148 | 6 | 3,165 | 29 |
| 1600–1999 | 3,056 | 95.50% | 141 | 3 | 3,173 | 27 |
| 2000 and above | 3,063 | 95.72% | 132 | 5 | 3,171 | 26 |

The slides, overshoots and knight crossings produced four short scores each and no wrong ones. The burst test had six short scores and no wrong ones. Unequal delays produced two wrong scores and staggered scans produced one. Frozen squares accounted for eight and combined faults for eleven. Of the 22 wrong scores, twelve had a partial flag and six more carried a comment on the first wrong move. **Four had neither.** Three of those four arose under combined faults and one with a frozen square. All 545 short scores had the partial flag.

The annotated export completed 443 of those 545 prefixes correctly, introduced a wrong move in 93 and stopped short on nine. Overall it was exact in 12,675 replays, short in nine and wrong in 116. Stockfish chose the correct line in 93 of the 173 ties it saw. The first candidate was correct in 88. The true line was among the candidates in 131.

As a separate ninth test, a bent path yielded 1,596 exact scores, four short and none wrong. All four were correct in the annotated export.

## How much did rating matter?

Each band contains 6,144 rated Lichess blitz games with both players in that band. Eight replays of a game are related observations. There are 24,576 source games across these four rows.

| Rating | Replays | Exact | Exact % | Short | Wrong | Wrong without partial flag | Annotated exact | Annotated wrong |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| under 1200 | 49,152 | 47,142 | 95.91% | 1,945 | 65 | 25 | 48,761 | 365 |
| 1200–1599 | 49,152 | 47,091 | 95.81% | 1,992 | 69 | 25 | 48,713 | 405 |
| 1600–1999 | 49,152 | 46,915 | 95.45% | 2,171 | 66 | 17 | 48,712 | 388 |
| 2000 and above | 49,152 | 46,808 | 95.23% | 2,286 | 58 | 26 | 48,746 | 372 |

The median game length rose from 56 to 61, 67 and 73 half-moves across the four bands. Longer scores gave the recorder more opportunities to lose a move.

| Half-moves | Replays | Exact | Exact % | Short | Wrong |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1–40 | 36,616 | 35,655 | 97.38% | 926 | 35 |
| 41–80 | 98,424 | 94,528 | 96.04% | 3,777 | 119 |
| 81–120 | 47,272 | 44,552 | 94.25% | 2,648 | 72 |
| 121+ | 14,296 | 13,221 | 92.48% | 1,043 | 32 |

To compare similar lengths, we used the same mix of game lengths for each rating band. We weighted the exact rate in each length group by that group's share of all replays in the table above. The rates become 95.59%, 95.73%, 95.57% and 95.59%. This descriptive comparison uses broad length groups. It does not isolate a causal effect of playing strength.

## What went wrong?

| Handling | Replays | Exact | Exact % | Short | Wrong | Wrong without partial flag | Annotated exact | Annotated wrong |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Straight slides | 24,576 | 24,519 | 99.77% | 57 | 0 | 0 | 24,576 | 0 |
| Overshoot and return | 24,576 | 24,519 | 99.77% | 57 | 0 | 0 | 24,576 | 0 |
| Knight crossings | 24,576 | 24,519 | 99.77% | 57 | 0 | 0 | 24,576 | 0 |
| Unequal lift and landing delays | 24,576 | 23,733 | 96.57% | 822 | 21 | 8 | 24,472 | 100 |
| Rank scans | 24,576 | 22,750 | 92.57% | 1,797 | 29 | 12 | 24,342 | 202 |
| Queued reports | 24,576 | 24,490 | 99.65% | 86 | 0 | 0 | 24,567 | 8 |
| One frozen square | 24,576 | 22,436 | 91.29% | 2,044 | 96 | 37 | 24,024 | 518 |
| Combined faults | 24,576 | 20,990 | 85.41% | 3,474 | 112 | 36 | 23,799 | 702 |

The same 57 games finished one half-move short in each of the first three rows. In 54, the final move was a king moving onto a centre square. In three, the last move was a rook move while castling on that side was still possible. The annotated export recovered all 57. Straight slides, overshoots, knight crossings and queued reports also had zero wrong **live** confirmations at the observations checked.

Across all eight profiles, 492 rated replays had a wrong live confirmation at some point. This includes games that later recovered. The warning logic triggered 22 times, six during rank scans and 16 during combined faults. A warning means the board stayed unexplained. A plausible alternative history can be wrong without causing a beep.

Of 8,394 short scores, 8,391 carried the partial flag. The three exceptions ended with a repeated position and missed 4, 4 and 12 half-moves. The recorder can mistake a repetition for a takeback or a repair. In the other direction, at least one move was wrong in 258 replays across 252 source games. Of these, 165 files carried the partial flag. Of the remaining 93, the first mismatch had a comment describing how the recorder obtained the move in 71. The other **22** had neither that comment nor the partial flag. A comment about inference gives a reader a reason to review the move. It cannot establish that the move was wrong.

## World Blitz

The 2024 and 2025 archives contributed 1,772 and 3,455 playable games. Their combined median length was 89 half-moves. These games have also been used to develop the recorder.

| Edition | Replays | Exact | Exact % | Short | Wrong | Wrong without partial flag | Annotated exact | Annotated wrong |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2024 | 14,176 | 13,071 | 92.21% | 1,086 | 19 | 3 | 13,980 | 147 |
| 2025 | 27,640 | 25,562 | 92.48% | 2,033 | 45 | 7 | 27,262 | 275 |

| Handling | Replays | Exact | Exact % | Short | Wrong | Wrong without partial flag | Annotated exact | Annotated wrong |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Straight slides | 5,227 | 5,123 | 98.01% | 104 | 0 | 0 | 5,227 | 0 |
| Overshoot and return | 5,227 | 5,123 | 98.01% | 104 | 0 | 0 | 5,227 | 0 |
| Knight crossings | 5,227 | 5,123 | 98.01% | 104 | 0 | 0 | 5,227 | 0 |
| Unequal lift and landing delays | 5,227 | 4,935 | 94.41% | 289 | 3 | 0 | 5,198 | 18 |
| Rank scans | 5,227 | 4,528 | 86.63% | 689 | 10 | 0 | 5,127 | 66 |
| Queued reports | 5,227 | 5,116 | 97.88% | 111 | 0 | 0 | 5,226 | 1 |
| One frozen square | 5,227 | 4,618 | 88.35% | 595 | 14 | 2 | 5,088 | 115 |
| Combined faults | 5,227 | 4,067 | 77.81% | 1,123 | 37 | 8 | 4,922 | 222 |

The same 104 games stopped one half-move short in each of the three drag profiles. Every one ended with a king moving onto a centre square. Across all profiles, 119 replays had a wrong live confirmation, all 3,119 short files had a partial flag and no alert fired. Of the 64 wrong files, 54 had a partial flag. Nine others had a comment on the first wrong move. One had neither.

## What Stockfish can do

The recorder first ranks the candidate histories by length and sensor evidence. After signing, it sends Stockfish only moves that are still tied at the first unresolved fork. It repeats the comparison if later forks remain. This changes only the annotated export. The engine never gets the source game. For example, `1. e4 e5 2. Nf3` and `1. Nf3 e5 2. e4` give the same piece placement. If the intermediate reports are missing, the board alone cannot choose between them. The [opening count in the recorder guide](README.md#what-the-sensors-can-establish) gives the limits under explicit assumptions.

| Replays that used Stockfish | Ties | Source line present | First candidate exact | Rook search exact | Stockfish exact |
| --- | ---: | ---: | ---: | ---: | ---: |
| Rated blitz | 2,260 | 1,847 | 1,242 | 1,162 | 1,365 |
| World Blitz | 620 | 489 | 306 | 278 | 387 |

Against the first candidate, Stockfish recovered 404 rated games and lost 281. For World Blitz it recovered 133 and lost 52. These counts compare whole continuations. When the true line has already fallen out of the search, an engine restricted to the candidates cannot restore it.

The annotated export also uses the recorder’s own ranking and uncertain endings. Of 8,394 short rated scores, it completed 6,994 correctly and introduced a wrong move in 1,254. The corresponding counts for World Blitz were 2,612 and 355. The entire annotated export reached 99.15% exact in rated blitz and 98.63% in World Blitz. Its wrong-score rates were 0.78% and 1.01%, compared with 0.13% and 0.15% for the confirmed export.

## Pieces that stray from a straight path

This additional test allowed a piece to graze a neighbouring square or travel beside its file before sliding back. Knights could turn twice. These trials are separate from the eight profiles above.

| Source | Replays | Exact | Short | Wrong | Annotated exact | Annotated wrong |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Rated blitz | 24,576 | 24,516 | 60 | 0 | 24,573 | 3 |
| World Blitz | 5,227 | 5,123 | 104 | 0 | 5,227 | 0 |

A rook crossing d3 on its way to d2 exposed a failure in the previous build. When the rook passed through d3, the recorder rewrote the queen's previous landing on d2 and put the whole exchange on d3. It now keeps both explanations while the capture is in progress. The repeat had no wrong live confirmations at the checked observations. All 164 short scores carried the partial flag. These results include the case that prompted the change.

Download the simulated [d2 trace](samples/rook-capture-d2.rook) and [d3 trace](samples/rook-capture-d3.rook) and open each with **Archive → Open trace**. The first fourteen readings match. Step through the next contacts and compare the signed PGNs. One gives `45... Qd2 46. Rxd2 e3 47. Rd6`, the other `45... Qd3 46. Rxd3 e3 47. Rd6`. Both sign a draw.

## Time spent processing a report

The rated comparison sent 52,605,574 reports. The slowest individual call took 251.21 ms under parallel load on Dune. The highest 99th percentile among the worker and profile combinations was 12.59 ms. Neither figure estimates a phone's display delay.

We reran seven selected worker partitions one at a time, covering another 299,919 events. The table measures a single call to the simulator's input handler, including decoding and move resolution. It excludes time waiting for the board, the radio, file writes, screen updates and post-game engine analysis. The affected games, their recorded discrepancies and the annotated totals matched the corresponding parallel runs. Hardware and other running jobs can change these times.

| Band, sample and split | Pattern | Seed | Events | Median ms | p95 ms | p99 ms | Max ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1:8 · 3/6 | combined | `3729374759` | 75,041 | 0.01 | 0.48 | 0.77 | 51.19 |
| 1:9 · 3/6 | sweep | `3725802448` | 69,979 | 0.01 | 0.49 | 0.87 | 19.23 |
| 2:9 · 4/6 | burst | `2085270913` | 31,125 | 0.09 | 0.69 | 1.22 | 7.53 |
| 2:9 · 1/6 | freeze | `2711898222` | 32,055 | 0.09 | 0.75 | 1.34 | 40.03 |
| 2:9 · 4/6 | overshoot | `2085270913` | 30,955 | 0.08 | 0.68 | 1.19 | 6.02 |
| 3:8 · 5/6 | freeze | `448311689` | 32,401 | 0.09 | 0.72 | 1.27 | 28.39 |
| 3:8 · 5/6 | knight | `448311689` | 28,363 | 0.09 | 0.66 | 1.15 | 7.15 |

## Other checks on this revision

A separate opening test covered all 400 legal move-and-reply pairs in 10,952 trials with a reconnect, a stale packet, a misplaced piece or an overlap. The recorder completed 10,168, marked 784 partial and kept the played line among the possibilities in all 10,952. No incorrect confirmed move appeared in that check.

| Generated test | Replays | Exact signed scores | Marked short scores | Wrong signed scores |
| --- | ---: | ---: | ---: | ---: |
| Normal handling and faults, seed 29128999 | 23,040 | 18,474 | 4,566 | 0 |
| Radio interruptions, seed 29127933 | 5,760 | 3,040 | 2,720 | 0 |

Run `rust-script tests/sweep.rs 29128999 16 --long` and `rust-script tests/sweep.rs 29127933 16 --long --radio` separately. Both include radio tests. The second set cut the simulated link 7,680 times and rejected 23,040 inputs. Generated games exercise the fault model. They do not replace measurements on human games.

To test an ambiguous order in the offline GM3 simulator, open `index.html#recorder-unknown-clean` and choose **See final score**. For a drag with a quarter-second delay and a queueing spike, open `index.html#recorder-drag-burst?latency=250` and choose **Play at game speed**. The full offline edition is on branch `gm3/rook-replay` at `24408ae`. It uses the offline Rook search fallback. The native app can run Stockfish after signing.

## Reproducing the measurements

Use Node 24.19.0, the locked packages and the game readers at revision `2b908ca7d39e8c6a7f2efa94232dbd78c62d7daf`. The [recorder guide](README.md) describes the input paths and how to run individual games. The checks kept the original and the annotated files separate and verified the result against the gesture. When histories tied, the engine saw only legal candidates. The test reloaded confirmed PGNs with chess.js and compared ordered UCI moves, including promotions. No engine evaluation counted as sensor evidence.

1. For the rated games use the first 402,653,184 decompressed bytes from https://database.lichess.org/standard/lichess_db_standard_rated_2025-12.pgn.zst (Lichess, CC0). SHA-256 is `9d257c9a4bc572e827d96a5513bd9a19f026ac52dac2c271a041d6b433493ec2`. The reader takes complete, standard-start, rated blitz records with moves and a result. Samples 4–9 are eligible games 3,073–9,216 within each band, in archive order. They were set aside for the first measurement of `d8966b0`. The comparison tables report a repeat after two World Blitz fixes and a capture fix prompted by a separate bent path test on game 104 in group 3, sample 5. Those games were already known when the recorder was updated. The first measurement had 187,957 exact, 8,392 short and 259 wrong. The repeat uses the same games and fault schedules. Treat the two runs as a paired comparison.
2. Run `rust-script tests/sweep.rs 48193621 6 --rated=0:4 --handling` in a separate output directory for each group and sample. Keep the recorder sources, tests, dependencies and evidence available there. Use groups 0–3. The base seeds for samples 4 through 9, in order, were `48193621`, `6758323`, `91006372`, `75410037`, `61034772`, `57462461`. Pass all 144 worker JSON files as arguments to `node tests/scorecard.mts`. The checker rejects missing partitions, duplicates and inconsistent totals. The measurement runner preserves failures. A completed sweep can contain wrong scores.
3. For World Blitz use the December 2024 and December 2025 Lichess broadcasts at https://database.lichess.org/#broadcasts (CC BY-SA 4.0). Run `node tests/handling.mts --blitz=2024 --seed=20261229 --split=0/16 --measure --compare` for the first partition. The 2025 base seed was `92611981`. For each partition index `i` from 0 through 15, pass `--split=i/16` and compute the seed as `(base + Math.imul(0x9e3779b1, i)) >>> 0`. The rated runner uses the same rule for its six partitions. Each worker stores its own seed.
4. The `--game` option takes the zero-based ID from the worker's issue list. For example, use `node tests/handling.mts --rated=2:5 --seed=2034566775 --mode=freeze --game=1006 --measure` for a four-half-move repetition. To audit a warning, find the first mismatch in the confirmed PGN, look up the comment at the position after that move and check the `RookScore` tag separately. The three short files without that tag ended with the same final piece placement, turn, castling rights and en passant state as the published scores.
5. For the fresh sample use the runner at `9bb6286592a1c640bebad5ac64d11e61dab9297d`. This revision adds the smaller sample and leaves the app and handling simulation unchanged. Use `rust-script tests/sweep.rs 29123009 3 --rated=0:10 --handling` once per group, in separate directories. Run the scorecard over the 12 files. The sample uses games 9,217–9,616 within each band. For bent paths on this sample use the same base seed with the group offset below.
6. For the separate bent paths, select `--mode=detour` without a split. Use the same rated sample bases, with the seed calculated as above using the rating group number plus one for `i`. Use `--seed=7391565 --compare` for both tournament years.

The virtual board starts each move after 80–469 ms. Crossing steps take 11–64 ms or, one quarter of the time, 98–307 ms. Eligible overshoots go one square beyond the target and come back. The delay test adds 80–500 ms of transport lag, 0–84 ms for placement and 0–89 ms for removal. Rank scans run every 30–109 ms. A burst queues ordered reports for 200–700 ms. A freeze keeps one square stale while others change. The combined test includes scans, different placement and removal delays, and a burst or freeze.

## Trying a physical board

Play `1. e4 e5 2. Bc4 Nc6 3. Bxf7+ Kxf7`. Slide the bishop past c4 to b5, then back to c4 while Black lifts the b8 knight. Check the move list before arranging the kings. Hold the kings for three seconds, then save the PGN and trace. If the board misses a landing, a video with the board in view can help establish when the piece settled. Report intervals alone cannot measure that delay.

The signed Mac app, iPhone simulator and Android emulator passed the embedded self-test. The iOS device target compiled without device signing. With two Android emulators, the live warning cleared after repair and three consecutive slips signed after 3.02–3.07 s. Leaving the app or switching off the simulated board's radio cancelled the interrupted hold and kept the score. These checks cannot establish how a physical Pro, its firmware or a phone handles a busy radio.
