import { SendError } from './errors.js';

/* The fake sender, for automated tests only: it makes up results and never opens a network connection.

   Every sender has the same interface, so the worker does not know which one it uses:
     name, simulated
     state()                   { connected, canSend, account }; leave it out when always ready
     send(email, context)      resolves to { providerId, threadId } when the provider took the email;
                               throws SendError (errors.js). Any other error counts as unknown.
     find(message)             { providerId, threadId } when the provider has the email, else null
     events(messages)          later news: [{ messageId, key, to: 'Bounced' | 'Replied' | 'Unsubscribed' | 'Accepted', detail }]
     confirmEvents()           optional: the news was stored
   context: { message, scenario }. scenario is only used here. */
export const SCENARIOS = { accepted: 'Every email is accepted', mixed: 'Mixed results: every status appears' };
const MIXED = ['accept', 'reject', 'unknown', 'bounce', 'reply', 'unsubscribe', 'retry', 'accept', 'accept', 'accept'];
const outcome = (scenario, m) => (scenario === 'mixed' ? MIXED[m.seq % MIXED.length] : 'accept');
const LATER = { bounce: ['Bounced', 'Simulated: mailbox does not exist'], reply: ['Replied', 'Simulated reply'], unsubscribe: ['Unsubscribed', 'Simulated unsubscribe'] };

export function createFakeSender() {
  const id = m => `sim-${m.id}`;
  return {
    name: 'fake', simulated: true,
    async send(email, { message, scenario }) {
      const o = outcome(scenario, message);
      if (o === 'reject') throw new SendError('rejected', 'Simulated: the provider refused the address');
      if (o === 'retry' && message.attempts < 2) throw new SendError('retry', 'Simulated: the provider is busy');
      if (o === 'unknown') throw new SendError('unknown', 'Simulated: no answer from the provider');
      return { providerId: id(message) };
    },
    async find(message) { return { providerId: id(message) }; },   // the made-up timeout lost the answer, not the email
    async events(messages) {
      return messages.filter(m => m.status === 'Accepted').flatMap(m => {
        const l = LATER[outcome(m.scenario, m)];
        return l ? [{ messageId: m.id, key: `sim-${m.id}-${l[0]}`, to: l[0], detail: l[1] }] : [];
      });
    },
  };
}
