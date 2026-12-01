# Real-device checklist — December 2026

Use the candidate that contains the feature under test. This checklist is for user acceptance, not scripted or headless evidence. Record device/model, OS, browser or app version, Studio/Core versions or SHAs, date, each step's result, and any visible error. Mark unrun items **Not run**; do not infer success from CI. Use disposable Threads, files and data directories for actions that change state. Do not put real conversation contents, tokens, private paths, or company data in shared reports.

## Zed / ACP

1. **Open a new conversation (#19).** In Zed, open a local test project, choose **Shellboy** under external agents, and start a new conversation. Send a harmless greeting. Expected: a new Shellboy conversation opens and returns an answer. Record Zed's display and the ACP log; do not count setup success alone.
2. **Resume an existing Thread (#13, #19).** In the same project, open the Shellboy agent's conversation/session list and select an existing disposable Thread. Expected: the selected Thread resumes, with its bounded history/load notice where applicable, and new prompts continue in that Thread rather than creating another one.
3. **Stream output and shell output (#11, #19).** Ask the agent to perform a harmless command in the test project. Expected: answer text streams and the shell/tool output is visible in Zed. Record any rendering or ordering problem.
4. **Stop a running Turn (#11, #19).** Start a prompt that produces a long, harmless response, then click Zed's **Stop** control. Expected: the current prompt's Turn is interrupted; note what Zed displays and whether any already-produced text remains. Do not interpret this as stopping the whole Shellboy Run.
5. **Answer a question (#16).** In a disposable Thread, cause the agent to ask one bounded question and wait for the answer UI. Click/select an answer and submit it. Expected: the form closes and the Thread continues with the chosen answer. If the same question is answered elsewhere, check that its stale form closes rather than accepting a second answer.
6. **Plan panel.** Ask for a multi-step task in the test project. Expected: the agent's plan appears in Zed and updates when steps change; record if the editor does not display it even when ACP reports an update.
7. **File mention (`@`-mention).** In the prompt box, type `@` and choose a harmless test file from the project picker. Send a request that refers to that file. Expected: the selected file is attached as context and the agent can answer about its test contents. Do not use a real secret or private file.
8. **Changed-file diffs.** In a disposable Git worktree with a clean baseline, ask the agent to make one small, reversible text edit. After the Turn ends, open its **Changed files** item and follow the file location. Expected: the text diff shows the edit; a new text file can show its diff, while binary/oversized or already-untracked files may show locations only. Confirm the report does not claim who made the change. Revert only this disposable worktree after recording the result.

## Studio v0.7.1 fixes (Core v0.20.0 / IPC 71)

Use the v0.7.1 candidate build and test Threads/apps that can be discarded. The icon checks require the packaged macOS or Windows app, not a browser build.

9. **Analytics refresh (#234).** Open **Analytics**, visit **Overview**, **Tokens**, **Compaction**, **Threads**, and **Resources** if available; note the displayed “as of” time/range. Navigate away and back, and change a period/section. Expected: no repeated Loading/chart flicker while activity occurs; the prior accepted view stays visible during a read. On return, only the currently open time bucket refreshes for bucketed charts while closed buckets remain; non-period summaries retain their as-of value. A period or section change performs a full read.
10. **All apps scope (#235).** Open a disposable app owned by an older test Thread. Then open a different Thread's **Conversation**, choose **Apps > All apps**, and use **Show more** if needed. Expected: the older Thread's app appears regardless of which Conversation was last open. Explicitly selecting a Thread remains scoped; archived apps are absent.
11. **Packaged app icon (#236).** On macOS, inspect the packaged app in Finder and a user-pinned Dock item; on Windows, inspect the installed app/shortcut in Explorer and Start. Expected: the existing Studio brand mark appears. On macOS, Studio remains an agent app: do not expect a separate running-app Dock icon. Record these as separate platform checks; package-resource tests are not visual acceptance.
12. **Set Thread parent (#239).** In a disposable Thread, open the top-right **⋯** menu, choose **Set parent**, select a different disposable parent, and confirm. Expected: the picker opens and the Thread appears under the selected parent after the owner event. If available, try a refused choice such as a cycle; expect a visible refusal, not a silent no-op. Close a picker while a choice is pending and check that a late result does not reopen it.
13. **Saved message leaves pending Activity (#237).** In a disposable Thread, prompt a harmless response and observe its pending Activity row while the Conversation updates. Expected: once the saved message appears in Conversation, only its matching pending Activity row disappears, including while the Work refresh is outstanding; an unrelated pending row stays. Do not use the Cancel affordance as the acceptance signal.

## Windows desktop startup

14. **Core lock-holder message (#513).** On a Windows 11 test machine, use a disposable data directory and a Core build containing #513. Start a test Core owner against that directory, then invoke explicit `shellboy serve` against the same directory from a second test process. Expected: startup refuses because the directory is locked and reports any attribution as the **last recorded owner**, with the recorded PID/start time (and other available details); this record is not proof the process is still alive. Do not stop the holder until you have recorded the result; never use a real owner.
15. **Studio startup error tab (#231).** With a disposable data directory and the Studio candidate on Windows 11, reproduce a Core startup failure such as the controlled lock conflict above. Expected: Studio opens its troubleshooting tab instead of ending at a popup, names the available cause, gives log/data-directory details and a next step. If offered **End that process and start again**, inspect the confirmation naming PID/start time and cancel; never terminate an unrelated or real owner. If safely reproducible, also check a Studio-server startup failure still leaves a local troubleshooting tab.

## Result record

- Device / OS / browser or desktop-app version:
- Studio version or SHA / Core version or SHA:
- Zed version and ACP log reference (if applicable):
- Steps completed and observed results (sanitize names and paths):
- Not run / blocked steps and why:
