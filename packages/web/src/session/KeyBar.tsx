// The keys under a session's terminal, for a hand without a keyboard. They go as the terminal's own do: one that went nowhere
// is said on the prompt box, and none follows before the owner has looked (KeysLost.tsx).
import { KEYS, type KeyName } from '@fleet/protocol/browser';
import { wsManager } from '../data/index.ts';
import { StillBox, useLost } from '../kit/index.ts';

/** The most used first: on a phone the bar scrolls, and what answers a question is in sight without that. */
const KEY_BAR: { key: KeyName | '1' | '2' | '3'; label: string; testId: string }[] = [
  { key: 'esc', label: 'Esc', testId: 'key-esc' },
  { key: 'enter', label: 'Enter', testId: 'key-enter' },
  { key: 'up', label: '↑', testId: 'key-up' },
  { key: 'down', label: '↓', testId: 'key-down' },
  { key: '1', label: '1', testId: 'key-1' },
  { key: '2', label: '2', testId: 'key-2' },
  { key: '3', label: '3', testId: 'key-3' },
  { key: 'tab', label: 'Tab', testId: 'key-tab' },
  { key: 'shift-tab', label: '⇧Tab', testId: 'key-shift-tab' },
  { key: 'left', label: '←', testId: 'key-left' },
  { key: 'right', label: '→', testId: 'key-right' },
  { key: 'ctrl-c', label: 'Ctrl-C', testId: 'key-ctrl-c' },
];

export function KeyBar({ sessionId }: { sessionId: string }) {
  const lost = useLost() !== null;
  const send = (key: string) => { wsManager.type(sessionId, key in KEYS ? KEYS[key as KeyName] : key); };
  return (
    <StillBox className="keybar" aria-label="Send a key to the session" data-keys-of=".xterm-helper-textarea">
      {KEY_BAR.map((k) => (
        <button key={k.testId} className="btn btn-key" disabled={lost} onClick={() => send(k.key)} data-testid={k.testId}>{k.label}</button>
      ))}
    </StillBox>
  );
}
