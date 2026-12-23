// @fleet/plugin-whatsapp: who waits for the owner in WhatsApp (ADR-017 §4). This door is its manifest, data only, with the
// risk the owner has to accept first; the hub runs ./hub.
import type { Manifest } from '@fleet/plugin-kit';

export const manifest: Manifest = {
  api: 1, id: 'whatsapp', title: 'WhatsApp', icon: 'chat', kind: 'chat', multiple: true,
  summary: 'Who waits for your answer in WhatsApp: people who wrote to you, and groups where you were named',
  // Nothing goes through the hub's own fetch: the linked device holds the connection.
  hosts: [], links: ['wa.me'],
  fields: [
    {
      name: 'accept', label: 'I know the risk and accept it', kind: 'accept', required: true,
      help: 'WhatsApp has no official way to read your own chats. Fleet links to it as WhatsApp Web does, with a client WhatsApp neither made nor allows: '
        + 'that breaks its terms of service, and WhatsApp can limit your number or ban it for good. '
        + 'Fleet only reads: it has no button or tool that writes, and it never marks a chat as read. '
        + 'But what it keeps to stay linked could write in your name, so it lies sealed on your own hub. '
        + 'To end it, remove this connection, or unlink it on the phone under Linked devices.',
    },
    {
      name: 'how', label: 'How to link your phone', kind: 'choice', required: true, initial: 'qr',
      options: [{ value: 'qr', label: 'Scan a code with the phone\'s camera' }, { value: 'code', label: 'Type a code on the phone' }],
      help: 'The code to scan needs a second screen. If you have Fleet open on the phone that has WhatsApp, choose the one to type.',
    },
    {
      name: 'phone', label: 'Your WhatsApp number', kind: 'text', required: true, when: { field: 'how', is: 'code' }, placeholder: '+1 555 010 0123',
      help: 'With its country code. It is only used to ask WhatsApp for the code.',
    },
  ],
};
