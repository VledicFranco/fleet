#!/bin/sh
# Turns on the repository's git hooks for this clone (today: pre-push, which runs the gates and, for main, checks
# local CI's verdict). Optional and reversible:  git config --unset core.hooksPath
git config core.hooksPath tools/hooks && chmod +x tools/hooks/pre-push && echo "Done: the gates run before every push, and main takes only a tree local CI passed."
