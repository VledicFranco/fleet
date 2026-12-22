# Where an Enter goes when a permission's dialog opens beside it (2026-12-22)

Real Claude Code 2.1.355 and 2.1.353 on Windows, permission mode `default`, one foreground `Write`, driven by
`../scripts/dialog-order.mjs` against a mock API: no login, no tokens. One run per line.

**An Enter that follows words pasted into the prompt box goes into the box, also when a dialog has stood there for 2 s.**
So the race of N-13 (a dialog drawn between Fleet's last look and its Enter) did not answer the dialog in any run. It was
seen only in `box.testkit.ts`, whose stand-in gives every Enter to the open dialog.

| Enter pressed | words in the box | empty box |
|---|---|---|
| 20 ms after the PermissionRequest hook came, no dialog yet | the prompt is taken | not run |
| 0 and 0.1 s after the dialog was drawn | the prompt is taken, the dialog stays open | ignored, the dialog stays open |
| 0.6 and 2 s after | the prompt is taken, the dialog stays open | **answers the dialog: the file is written** |

Both versions gave the same results.

**The dialog does not wait for the PermissionRequest hook** (2.1.355): with that hook held 3 s it was drawn 0.3 to 0.5 s after
the hook came. It does wait for PreToolUse: with that one held 3 s, a prompt typed meanwhile was taken at once, and the dialog came
after the hook's answer. A maintainer says the same in anthropics/claude-code#12176. The comment in
`packages/node/src/hooks/receiver.ts` (a dialog is drawn only after the reply) is therefore wrong for this case.

Not checked: Linux and macOS, other tools' dialogs, background agents (anthropics/claude-code#82150 says their dialog does
wait for the hook), several dialogs at once, a computer under load.
