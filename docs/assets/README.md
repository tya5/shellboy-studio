# README picture

`studio-app.en.png` (English) and `studio-app.png` (Japanese) show the same state of the same screen: Shellboy Studio with a conversation on the left and, on the right, the release board that came out of it. The project, people and dates are invented.

**The picture is a replay.** On December 31, 2026 the model `gpt-6.2-sol` built this board in a trial. For the picture, a small scripted program took the model's place and gave back that run's nine commands and its reply. Shellboy ran the commands again on a fresh copy of the sample project, so the board, its service and its files are real. In the Japanese picture, the page and the text of the reply were not edited. For the English picture we rewrote the words of the project, the requests, the page and the reply in English, and set the page's fonts and line height for English. The dates, counts and steps are the same. In the commands, one name was changed: Studio's guides are now called `studio-guide`.

**What the replay changes on screen**

- `demo / small` is the name of the scripted program, not of a model.
- The clock shows 04:23 for the request and 04:28 for the reply in the Japanese picture, and 09:18 and 09:23 in the English one. The program waited four minutes on purpose. The trial itself took 3 min 14 s.
- We put the board beside the conversation by hand and closed the side panels. Studio does not split the view by itself.

**The project was prepared.** We wrote a small sample project in Japanese: a release plan, issue files, team notes and one night's test results. The agent did not create that data.

**One question came before the request.** In the same conversation we first asked where last night's test had failed. In the picture's conversation we wrote that answer ourselves.

> 昨夜のテスト、どこで落ちた？

In the English picture's conversation: "What failed in last night's tests?"

Then we asked for the board:

> 2.4 の残りと公開日を、ひと目で分かる画面にして。次回に回すかどうかも、その画面で決めたい

In the English picture: "Make me a screen with what's left in 2.4 and the release date. I'll decide there what can wait."

**Three tries with the real model.** We gave the same project, question and request to three fresh setups. From the request to the reply took 3 min 14 s, 4 min 41 s and 5 min 2 s. The three boards looked different, but each had the right counts and dates. The picture replays the first. Two earlier starts are not counted: we stopped both because their setup did not match Studio's.

**What the board changes.** Moving the CSV export work to the next release edits four sample issue files and brings the forecast back from February 5 to February 3. A small service that the agent wrote for the board makes the change; no new model request is sent. The picture shows the board before that change. It does not show a nightly check.

**Setup**

| | Trial with the real model | Picture |
| --- | --- | --- |
| Core | v0.33.0 | v0.34.0 release candidate, `b375cd88bf7d74322ec863c1b93df6e711bbe700` |
| Studio | development build, `7df5d87feab491dcac54fde4e60ed1b3f7a32cba` | development build, `1bfafbeac3cbc48c1534a00f3e46ed25c05b06cb` |
| Model | `gpt-6.2-sol` | none; scripted replay |

The picture is an unedited 2560 x 1600 capture of a 1280 x 800 window. Another run, model or project will give a different screen and time.
